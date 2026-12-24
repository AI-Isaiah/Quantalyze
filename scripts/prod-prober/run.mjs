#!/usr/bin/env node
/**
 * prod-prober — the periodic production prober (phase 164.1).
 *
 * ============================================================================
 * CLI CONTRACT — .github/workflows/prod-prober.yml pastes this VERBATIM (plan 05).
 * ============================================================================
 *
 *   node scripts/prod-prober/run.mjs                              # live run, ALL arms
 *   node scripts/prod-prober/run.mjs --self-test                  # fixtures only, NO network
 *   node scripts/prod-prober/run.mjs --arm <name>                 # narrowed DIAGNOSTIC (never exits 0)
 *   node scripts/prod-prober/run.mjs --capture-manifest --out <p> # capture the cron oracle FROM PROD
 *   node scripts/prod-prober/run.mjs --preflight-repoint [--manifest <p>] # ABORT non-zero on a
 *                                                                 # live-vs-manifest mismatch; WRITES NOTHING (plan 04)
 *
 * Registered arms (FIVE, equal to ARMS_FLOOR): pyapi06, cron-obs, cron-drift, mt5, freshness.
 *
 * Exit codes:
 *   0  live run, every registered arm executed and measured, no defects, floors held
 *   1  at least one defect, a floor regression, or an ABSURDITY — the prober's
 *      two independent tallies of its own work disagree.
 *      ⚠️ The floor is now MET BY THE REGISTRY (5 arms / floor 5), so a `floor`
 *      defect no longer means "not finished yet" — it means AN ARM WAS REMOVED.
 *   2  NARROWED DIAGNOSTIC RUN that found no defects. Deliberately NOT 0: a run
 *      that executed a subset of arms must never be mistakable for a passing
 *      gate. That mistake — a partial check reading as a full PASS — is the
 *      SKIP-01 shape this phase exists to eliminate.
 *   3  usage or environment error
 *
 * ⚠️ Local and CI invocations must be byte-identical in MODE. A wrapper that
 * changes the invocation changes the result.
 *
 * ============================================================================
 * TWO RULES THAT ARE NOT NEGOTIABLE
 * ============================================================================
 *
 * D-04 — ALL REGISTERED ARMS RUN, EVERY TIME, AND THE EXIT CODE IS DECIDED
 * ONCE, AT THE END. There is no early return on the first failing arm. A
 * first-failure exit is precisely the OPS-08-F8 defect: it hides every fault
 * behind whichever one happened to be checked first, so the second outage is
 * only discovered after the first is fixed. Arms aggregate into one defect
 * table and the table decides the exit code.
 *
 * D-06 — AN ABSENT CREDENTIAL IS A HARD FAILURE NAMING THE CREDENTIAL, NEVER A
 * SKIP. `.github/workflows/phase-19-stability.yml:54-58` is the shape that is
 * forbidden here: an unset secret prints a `::warning::` and then `exit 0`, so
 * a soak gate that measured NOTHING reads green forever. In this runner an
 * absent name is a `credential-absent` defect, the arm is BLOCKED (its `run` is
 * never invoked, so it cannot report a misleading verdict either), and the run
 * exits 1. There is no code path that returns 0 with a credential absent.
 *
 * ⛔ NEVER PRINTS A VALUE. Only env NAMES, status codes, machine codes, counts,
 * closed-set tags and lengths (Phase 280, OPSA-02: no response body, no pg_net
 * error text and no unrecognised status token reaches a defect line). Every
 * string is additionally passed through a scrubber that replaces any non-empty
 * `requiredEnv` VALUE with `<redacted>` before it reaches the log or a defect
 * row. This repository and its Actions logs are public (threat T-164.1-01).
 *
 * ============================================================================
 * WHAT DEFECT CLASS THIS EXISTS FOR
 * ============================================================================
 * Four production outages, each MEASURED, each of which ran for days while
 * every instrument anyone was looking at read green. They are not four
 * unrelated bugs; they are one shape — a signal that was never actually
 * observed, standing in for one that was.
 *
 * PYAPI-06 — the analytics service key. 2026-08-25: five consecutive 401s from
 * the analytics service with ZERO mismatch lines anywhere. `/health` is
 * unauthenticated, so it stayed green throughout and said nothing about the
 * key; a 401 never trips the 140.2 breaker either. A trailing newline on a
 * pasted secret is enough to produce it. Nothing measured the key end to end.
 *
 * CRON-OBS-01 — the async cron HTTP result. PROD `cron.job` jobid 1 answered
 * 401 EVERY HOUR FOR SEVEN DAYS behind a completely green cron history.
 * ⛔ THE STANDING RULE THIS BUYS: `cron.job_run_details.status` IS NOT
 * EVIDENCE. `net.http_post` is ASYNC — the job row records that the request
 * was ENQUEUED, and reads `succeeded` whether the far end answered 200, 401 or
 * nothing at all. The only place the real answer lives is `net._http_response`,
 * and before this prober nothing in this repository read it.
 *
 * CRON-DRIFT-01 — the inline key nobody compared. PROD's `cron.job` command
 * can be OLDER than the repo's migration, or carry an inline credential that no
 * migration ever contained, and no gate compared the two. The oracle is a
 * COMMITTED manifest of the ACHIEVABLE Vault-backed command (D-13), not
 * something derived from migrations: `20260408215026`'s GUC design returns
 * 42501 on Supabase and could never have run here, so deriving from migrations
 * would enshrine an unrunnable design as the standard PROD is judged against.
 *
 * MT5-WEDGE-OBS-01 — the modal dialog behind a healthy container. The MT5
 * terminal wedged into a -10005 IPC timeout THREE TIMES IN ONE DAY while its
 * container was healthy and its logs were quiet, because a modal login dialog
 * was blocking the IPC bridge — and that dialog survives redeploys via the
 * persistent volume. -10004 (bridge not attached) and -10005 (bridge attached,
 * terminal not answering) have opposite remedies, so reporting them as one
 * failure is not a shortcut, it is a wrong instruction to the operator.
 */

import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { createSeams, realFetch, realSqlRunner, realSshRunner } from "./seams.mjs";
import { ARM as PYAPI06_ARM } from "./arms/pyapi06.mjs";
// Namespace import: the mt5 scenarios assert against the COMMITTED probe
// constant and the argv builder as well as the ARM.
import * as MT5_MOD from "./arms/mt5.mjs";
// Namespace imports: the SQL-read-only self-test scenario ranges over every
// exported `*_SQL` constant of every SQL arm, which needs the whole namespace
// rather than the ARM alone.
import * as CRON_OBS_MOD from "./arms/cron-obs.mjs";
import * as CRON_DRIFT_MOD from "./arms/cron-drift.mjs";
import * as FRESHNESS_MOD from "./arms/freshness.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURE_ROOT = join(HERE, "fixtures");

/**
 * The arm modules that issue SQL. Their exported `*_SQL` constants are asserted
 * READ-ONLY by a self-test scenario — the assertion ranges over this list, so an
 * arm added without being listed here is caught by the same scenario's
 * "every SQL arm contributes at least two constants" leg rather than silently
 * escaping the check.
 */
const SQL_ARM_MODULES = [
  { name: "cron-obs", module: CRON_OBS_MOD },
  { name: "cron-drift", module: CRON_DRIFT_MOD },
  { name: "freshness", module: FRESHNESS_MOD },
];

/**
 * The committed cron oracle the `cron-drift` arm compares PROD against (D-13).
 * RE-EXPORTED from the arm that owns it, so the path is one string in one
 * place; plan 06 captures the file itself from PROD.
 */
export const MANIFEST_PATH = CRON_DRIFT_MOD.MANIFEST_PATH;

/**
 * D-08 — the pinned arm floor. FIVE: pyapi06, cron-obs, cron-drift, mt5, freshness.
 *
 * ✅ MET: the registry is exactly five, so a live run no longer reports
 * `floor`. From here a `floor` defect means an arm was REMOVED.
 *
 * ⚠️ This number was pinned at 4 while only ONE arm existed, on purpose: for
 * two plans a live run reported `1 registered arm(s) < floor 4` and exited 1,
 * because an incomplete prober must be LOUD. The alternative — ratcheting the
 * floor up as arms land — is a floor that can only ever agree with reality,
 * which is not a floor. Lowering this number is how an arm disappears quietly.
 * ⭐ Phase 233 (FRESH-02) raised it 4 to 5 with the `freshness` arm, in the
 * same commit as the registry, the wiring pins and the workflow text.
 */
export const ARMS_FLOOR = 5;

/** The counted `--self-test` scenario set. See the renumbering warning on `selfTest`. */
export const SELF_TEST_SCENARIOS = 142;

/**
 * Every defect this prober can report. EXPORTED so the plan-05 wiring test can
 * range over it rather than restating it — a list restated in a test is a
 * second thing to drift; a list the implementation owns is not.
 *
 * ⚠️ ALL TWENTY KINDS WERE REGISTERED UP FRONT in plan 01, including the cron
 * and mt5 kinds no arm raised yet. Plans 03 and 04 then added SCENARIOS, not
 * kinds, and the wiring test's `EXPECTED_DEFECT_KINDS` pin never had to move
 * for an arm that was always going to land.
 *
 * ⚠️ THE TWENTY-FIRST, `mt5-not-authorized`, WAS NOT REGISTERED UP FRONT — it
 * landed in phase 164.8.3 with its fixture, its remedy, its `KIND_ASSERTIONS`
 * entry and both scenario counters in the SAME commit, because every gate below
 * refuses a partial landing. That is the rule, not an exception to it.
 * ✅ Every one of the twenty-one is now raised by a registered arm and asserted
 * BY NAME in `selfTest`.
 *
 * ⚠️ THE TWENTY-SECOND, `cron-ledger-fanout-failed`, landed in the Phase 164.6
 * review fix the same way: its fixture, its remedy, its `KIND_ASSERTIONS` entry
 * and both scenario counters in ONE commit. cron-obs raises it when a run of
 * the ledger refresh fan-out ended in an error of that function, which the
 * fan-out now does on purpose when every candidate of a tick failed.
 * ⭐ Phase 164.6 round 2 re-scoped it and added THREE MORE the same way:
 * `cron-ledger-fanout-failed` now counts every run that finished outside the
 * success form; `cron-ledger-fanout-stuck` (a hung run), `-absent` (fewer than
 * 2 runs in 3h) and `-candidate-failed` (committed `candidate_enqueue_failed`
 * rows, since the fan-out no longer raises when every candidate fails).
 *
 * ⭐ Phase 233 (FRESH-02) added `freshness-stale` the same way: its fixture, its
 * remedy, its `KIND_ASSERTIONS` entry and both scenario counters in ONE commit.
 * Plan 233-04 added `freshness-no-scope` by the same rule: an empty scope pages.
 */
export const DEFECT_KINDS = [
  // harness-wide
  "credential-absent",
  "measure-fail",
  // pyapi06 (plan 01)
  "pyapi06-keyed-refused",
  "pyapi06-absent-accepted",
  "pyapi06-absent-uncoded",
  "pyapi06-wrong-key-accepted",
  "pyapi06-health-degraded",
  // cron-obs + cron-drift (plan 03)
  "cron-no-observation",
  "cron-non-2xx",
  "cron-transport-error",
  "cron-ledger-fanout-failed",
  "cron-ledger-fanout-stuck",
  "cron-ledger-fanout-absent",
  "cron-ledger-fanout-candidate-failed",
  // Phase 246 ALERTREADERS (ALRT-08): the match engine's 200 body status.
  "cron-body-failed",
  "cron-body-unreadable",
  // Phase 280 PROBER (OPSA-05, founder ruling 2026-12-07): a healthy-status body
  // (`ok`, `partial`, and since the review WR-02 also `disabled` and
  // `no_allocators`) whose `failed` count is above 0. Reverses decision MATCH-ARM (Phase 246).
  "cron-body-allocator-failed",
  // Phase 280 PROBER review SFH-M1: the manifest lists an active prod_prober_dispatch
  // job but no `trigger=pg_cron` contact completed in the last 3h.
  "prober-dispatch-silent",
  // Phase 246 ALERTREADERS plan 06 (ALRT-05): the alarm's own observer rows.
  "cron-ops-staleness-absent",
  "cron-ops-staleness-delivery-failed",
  "cron-drift",
  "cron-secret-in-command",
  "manifest-invalid",
  // mt5 (plan 04)
  "mt5-no-ipc",
  "mt5-ipc-timeout",
  // Added in phase 164.8.3: -6 has exactly ONE cause and ONE remedy, so
  // reporting it as the residual `mt5-terminal-error` handed the operator a
  // lookup instruction instead of the fix. Two real investigations paid for it.
  "mt5-not-authorized",
  "mt5-ssh-transport",
  "mt5-probe-timeout",
  "mt5-terminal-error",
  // freshness (phase 233)
  "freshness-no-scope",
  "freshness-stale",
  // floors — findings about the INSTRUMENT, not about production
  "floor",
  "absurdity",
];

/**
 * The registered arms — FIVE, equal to `ARMS_FLOOR`. Removing one is a `floor`
 * defect on the next run, which is the point.
 */
export const ARMS = [PYAPI06_ARM, CRON_OBS_MOD.ARM, CRON_DRIFT_MOD.ARM, MT5_MOD.ARM, FRESHNESS_MOD.ARM];

/**
 * Per-NAME remedy for `credential-absent`. Names only — these strings are
 * printed into a public Actions log.
 */
const CREDENTIAL_REMEDIES = {
  ANALYTICS_BASE_URL:
    "Set the repo variable ANALYTICS_BASE_URL to the public analytics base URL (the same default .github/workflows/analytics-deploy-verify.yml carries).",
  ANALYTICS_SERVICE_KEY:
    "Set the GitHub Actions secret ANALYTICS_SERVICE_KEY from Railway's SERVICE_KEY, through a trimming pipe — Railway is the source of truth, copy Railway → GitHub, never the reverse.",
  PROBER_POOLER_URL:
    "Set PROBER_POOLER_URL to the PROD Supabase SESSION POOLER URL (port 5432, IPv4) WITHOUT a password in it — the password travels separately as PGPASSWORD. The workflow must add-mask it before any step can print it.",
  SUPABASE_DB_PASSWORD:
    "Set the existing GitHub Actions secret SUPABASE_DB_PASSWORD on the prod-prober workflow's job. It is passed to psql as PGPASSWORD in the child environment only, never inside the URL.",
  RAILWAY_API_TOKEN:
    "Set the GitHub Actions secret RAILWAY_API_TOKEN to a WORKSPACE- or ACCOUNT-scoped Railway token. ⛔ The CLI's other, shorter credential variable — the PROJECT slot — is a DIFFERENT slot and `railway ssh` refuses it, so a project-scoped token would make every run report mt5-ssh-transport for a self-inflicted reason.",
  RAILWAY_PROJECT_ID:
    "Set the repo variable RAILWAY_PROJECT_ID to the Railway project id that hosts the mt5-gateway service. It is a repo VARIABLE, not a secret, and reaches the CLI only as the -p flag.",
  RAILWAY_MT5_SERVICE:
    "Set the repo variable RAILWAY_MT5_SERVICE to the gateway service name (mt5-gateway). It is a repo VARIABLE, not a secret, and reaches the CLI only as the -s flag.",
  RAILWAY_ENVIRONMENT:
    "Set the repo variable RAILWAY_ENVIRONMENT to the Railway environment the gateway runs in (production). It is a repo VARIABLE, not a secret, and reaches the CLI only as the -e flag.",
};

const DEFAULT_CREDENTIAL_REMEDY =
  "Set this name in the prod-prober workflow's env (a secret if it is credential material, a repo variable otherwise). An absent credential is a failing run, never a skipped one.";

// ---------------------------------------------------------------------------
// Value scrubbing (threat T-164.1-01)
// ---------------------------------------------------------------------------

/**
 * Build a function that replaces every non-empty `requiredEnv` VALUE with
 * `<redacted>`.
 *
 * Longest value first, so a value that contains another does not leave a
 * fragment behind. This is the BELT; each arm's own never-print-a-value
 * discipline is the braces. Self-test scenario 12 injects sentinel values and
 * asserts no captured line and no defect detail carries them.
 */
/**
 * Env NAMES whose values are PUBLIC IDENTIFIERS, not credentials.
 *
 * All three are GitHub `vars`, never `secrets`; all three appear verbatim in
 * `.github/workflows/prod-prober.yml`; and their LIVE values are ordinary
 * words ("production", "mt5-gateway"). Redacting them protects nothing and
 * destroys the one row an operator reads when the transport is broken —
 * measured at plan 04 as `the <redacted> relay refused the <redacted> session`
 * (WINDOWS 37). The step summary and the auto-filed issue copy that log
 * verbatim (D-03), so the damage reaches the first thing a human sees.
 *
 * ⛔ A name goes on this list ONLY if its value is already public in a
 * committed file. Everything NOT listed is redacted regardless of length:
 * there is deliberately NO minimum-length exemption, because a short secret is
 * still a secret and a length floor would be fail-OPEN. WINDOWS 36 (a
 * one-character password mangling unrelated text) is therefore left standing
 * ON PURPOSE — it is the fail-SAFE cost, and trading it for a fail-open rule
 * would be a strictly worse control.
 *
 * ⚠️ `ANALYTICS_BASE_URL` is deliberately NOT here: self-test scenario 12 pins
 * it as redacted, and a base URL is worth not echoing even though it is not
 * secret. This list is the minimum that closes WINDOWS 37, nothing wider.
 */
export const NON_SECRET_ENV = ["RAILWAY_PROJECT_ID", "RAILWAY_MT5_SERVICE", "RAILWAY_ENVIRONMENT"];

function makeScrubber(arms, env) {
  const values = [];
  for (const arm of arms) {
    for (const name of arm.requiredEnv) {
      if (NON_SECRET_ENV.includes(name)) continue;
      const value = env[name];
      if (typeof value === "string" && value.length > 0) values.push(value);
    }
  }
  values.sort((a, b) => b.length - a.length);
  return (text) => {
    if (typeof text !== "string") return text;
    let out = text;
    for (const value of values) out = out.split(value).join("<redacted>");
    return out;
  };
}

// ---------------------------------------------------------------------------
// The prober's own contact write (Phase 164.1.1 plan 01, D-02/CTX-02)
// ---------------------------------------------------------------------------
//
// A run that measures nothing else still records that it RAN. The contact
// row is what `public.prod_prober_cadence_check()` reads — see
// supabase/migrations/20260918120000_prod_prober_cadence.sql — and it is
// written UNCONDITIONALLY: whether every arm was green, some arm was red, or
// every arm was credential-blocked, this write still happens. A trigger on
// the READ side would measure requests, not runs, and would report healthy
// while GitHub silently drops the prober — the exact failure this phase
// exists to close.
//
// This is a STEP, deliberately SEPARATE from the five registered arms
// (RESEARCH Finding 5): the arms enforce a read-only SQL discipline of their
// own (`cron-obs.mjs`'s own header: "THIS ARM THEREFORE NEVER SELECTS
// cron.job_run_details.status"), and a write folded into one of them would
// perturb that discipline and the self-test's own read-only-SQL scenario
// (which ranges over SQL_ARM_MODULES, not this file — see that scenario's own
// comment for why this constant does not need to be added there).

/** The `cron_name` the contact row is written under — see D-01/D-02. */
export const PROD_PROBER_CRON_NAME = "prod_prober";

/**
 * The single INSERT statement TEMPLATE the contact write issues. The literal
 * placeholders `{{STATUS}}` and `{{TRIGGER}}` are the ONLY things that vary
 * between the shipped forms (`contactInsertSql(status, trigger)`), all derived
 * from this template — never hand-typed statements — so a future column or
 * table-name change cannot move one form and leave another behind.
 *
 * ⛔ NO PARAMETER INTERPOLATION of anything that came from the environment:
 * every shipped form is a compile-time constant (the trigger is CHOSEN from
 * the closed `CONTACT_TRIGGER_TOKENS` list by `contactTrigger`, never built
 * from the input).
 * Columns are named explicitly; `started_at` and `completed_at` are both
 * `now()`; `error` is always NULL (this row records that the prober RAN, not
 * the run's own defects — those live in this run's own report); `metadata`
 * carries only a name, an integer and one of the four trigger tokens. `RETURNING 1` makes a zero-row INSERT
 * distinguishable from a one-row INSERT via the returned row count — an
 * INSERT that silently lands zero rows is itself a defect to surface.
 */
export const CONTACT_INSERT_SQL =
  `INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status, error, metadata) ` +
  `VALUES ('${PROD_PROBER_CRON_NAME}', now(), now(), '{{STATUS}}', NULL, jsonb_build_object('schema_version', 1, 'trigger', '{{TRIGGER}}')) ` +
  `RETURNING 1`;

/**
 * The ONLY four values the contact row's `metadata.trigger` can take (Phase 280
 * review SFH-M1). `pg_cron` is the PROD dispatch (the workflow passes
 * `TRIGGER=pg_cron`); `schedule` and `workflow_dispatch` are GitHub's own event
 * names; `other` is everything else (a local run, a `push`). The cron-obs
 * dispatch check counts `trigger = 'pg_cron'` rows, so a dead dispatch can no
 * longer hide behind the `schedule:` fallback's contacts.
 */
export const CONTACT_TRIGGER_TOKENS = ["pg_cron", "schedule", "workflow_dispatch", "other"];

/**
 * Pure. Map the run's environment onto ONE of `CONTACT_TRIGGER_TOKENS`.
 * ⛔ The result is chosen FROM the closed list, never built from the input, so
 * no environment text can reach the INSERT (the statement stays a compile-time
 * constant per token, like the status literal).
 */
export function contactTrigger(env) {
  const e = env || {};
  if (e.TRIGGER === "pg_cron") return "pg_cron";
  if (e.GITHUB_EVENT_NAME === "schedule") return "schedule";
  if (e.GITHUB_EVENT_NAME === "workflow_dispatch") return "workflow_dispatch";
  return "other";
}

/** The shipped statement for one status literal and one trigger token. */
export function contactInsertSql(status, trigger) {
  return CONTACT_INSERT_SQL.replace("{{STATUS}}", status).replace("{{TRIGGER}}", trigger);
}

/**
 * How many non-empty lines `psql -At -q … RETURNING 1` printed — its own row count.
 *
 * ⛔ Deliberately DUMB: every non-empty line is a row, so a zero-row INSERT
 * stays visible as a defect. That dumbness is only safe because the sql seam
 * passes `-q`; without it psql adds its COMMAND TAG (`INSERT 0 1`) as a second
 * line and a correctly written row counts as two. Exported so
 * `src/__tests__/prod-prober-wiring.test.ts` can pin both shapes.
 */
export function countReturnedRows(stdout) {
  return String(stdout || "")
    .split("\n")
    .filter((line) => line.trim().length > 0).length;
}

/**
 * Write the prober's own contact row (D-02). Runs AFTER the five arms and
 * AFTER the delta/seamInvocations/armsWithSeamActivity snapshot that feeds
 * the absurdity floor — see the call site in `runProber` for why that
 * ordering is load-bearing: a run in which every arm is credential-blocked
 * must still write this row, and `absurdityViolations` would otherwise read
 * that write as `armsExecuted === 0 && seamInvocations > 0` and report the
 * instrument as broken when it is doing exactly what D-02 requires.
 *
 * @param {object} opts
 * @param {object} opts.seams        from `createSeams`
 * @param {(s:string)=>void} opts.log
 * @param {Function} opts.addDefect  the SAME closure `runProber` uses — reuses
 *        the `measure-fail` kind; a new kind would move
 *        `EXPECTED_DEFECT_KINDS` in `src/__tests__/prod-prober-wiring.test.ts`
 *        for no gain, since "the prober could not record its contact" is
 *        precisely a failure to measure.
 * @param {boolean} opts.hadDefects  whether this run had already produced a
 *        defect (arms + absurdity) BEFORE this call — decides the status
 *        literal ('ok' when false, 'error' when true).
 * @param {Record<string,string|undefined>} [opts.env]  the run's environment;
 *        only `TRIGGER` and `GITHUB_EVENT_NAME` are read, through `contactTrigger`.
 * @returns {Promise<boolean>} true iff the row was confirmed written
 */
export async function recordProberContact({ seams, log, addDefect, hadDefects, env }) {
  const out = typeof log === "function" ? log : () => {};
  const before = seams.tally.sql;
  const sql = contactInsertSql(hadDefects ? "error" : "ok", contactTrigger(env));
  const result = await seams.sql("record-contact", sql);
  const madeCall = seams.tally.sql - before;

  if (result.measureFail) {
    addDefect(
      "measure-fail",
      "record-contact",
      null,
      `the prober's own cadence row could not be written (${result.measureFail}) — the next ` +
        `prod_prober_cadence_check() tick will see a widening gap for a reason that is in this log`,
    );
    out(`contact: NOT RECORDED (psql could not run; sql seam call(s): ${madeCall})`);
    return false;
  }
  if (result.status !== 0) {
    addDefect(
      "measure-fail",
      "record-contact",
      null,
      `the prober's own cadence row could not be written (psql exited ${result.status}) — the next ` +
        `prod_prober_cadence_check() tick will see a widening gap for a reason that is in this log`,
    );
    out(`contact: NOT RECORDED (psql exited ${result.status}; sql seam call(s): ${madeCall})`);
    return false;
  }
  const rows = countReturnedRows(result.stdout);
  if (rows !== 1) {
    addDefect(
      "measure-fail",
      "record-contact",
      null,
      `the prober's own cadence row landed ${rows} row(s), not exactly 1 (RETURNING 1) — an INSERT ` +
        `that silently lands zero rows is itself a defect to surface, and the next ` +
        `prod_prober_cadence_check() tick will see a widening gap for a reason that is in this log`,
    );
    out(`contact: NOT RECORDED (${rows} row(s) returned, expected 1; sql seam call(s): ${madeCall})`);
    return false;
  }
  out(`contact: recorded (sql seam call(s): ${madeCall})`);
  return true;
}

// ---------------------------------------------------------------------------
// The absurdity floor: the prober's own counts must agree
// ---------------------------------------------------------------------------

/**
 * Cross-check the verdict loop's count of executed arms against the seams'
 * independent count of I/O that actually happened.
 *
 * An arm the loop believes it ran, that made NO seam call, did not measure
 * anything — and a report built on it is not a measurement. This is the one
 * floor that catches a stubbed, mocked or short-circuited run from INSIDE the
 * process, which is why the self-test can prove it fires: a seam wrapper that
 * skips the tally produces executed=1 / seam-invocations=0 by construction.
 *
 * @param {{armsExecuted: number, seamInvocations: number, armsWithSeamActivity: number}} counts
 * @returns {string[]} one sentence per violation; empty when the counts agree
 */
export function absurdityViolations({ armsExecuted, seamInvocations, armsWithSeamActivity }) {
  const gate = "MEASURE_FAIL — this is the GATE failing, not production:";
  const tail = `(executed=${armsExecuted} seam-invocations=${seamInvocations} arms-with-seam-activity=${armsWithSeamActivity})`;
  const isCount = (n) => Number.isInteger(n) && n >= 0;

  // An absent or malformed measurement must never read as a consistent one.
  if (![armsExecuted, seamInvocations, armsWithSeamActivity].every(isCount)) {
    return [
      `${gate} the three counts cannot be cross-checked because at least one is not a non-negative ` +
        `integer ${tail}. An unmeasurable count is not a count of zero.`,
    ];
  }

  const out = [];
  if (armsExecuted > armsWithSeamActivity) {
    out.push(
      `${gate} the verdict loop counted ${armsExecuted} executed arm(s) but only ` +
        `${armsWithSeamActivity} arm(s) recorded a single seam invocation of their own ${tail}. ` +
        `${armsExecuted - armsWithSeamActivity} arm(s) were CLAIMED without performing any I/O — ` +
        `neither the arms line nor the defect table above is a measurement on this run.`,
    );
  }
  if (armsWithSeamActivity > armsExecuted) {
    out.push(
      `${gate} ${armsWithSeamActivity} arm(s) performed I/O but the verdict loop counted only ` +
        `${armsExecuted} executed arm(s) ${tail}. Work happened that no verdict describes.`,
    );
  }
  if (armsExecuted > seamInvocations) {
    out.push(
      `${gate} the verdict loop counted ${armsExecuted} executed arm(s) against ${seamInvocations} ` +
        `total seam invocation(s) ${tail}. An arm cannot execute without touching a seam.`,
    );
  }
  if (armsExecuted === 0 && seamInvocations > 0) {
    out.push(
      `${gate} ${seamInvocations} seam invocation(s) happened while the verdict loop counted zero ` +
        `executed arms ${tail}. The I/O is UNACCOUNTED for.`,
    );
  }
  return out;
}

// ---------------------------------------------------------------------------
// The verdict loop
// ---------------------------------------------------------------------------

/**
 * Run every registered arm, aggregate, decide the exit code ONCE.
 *
 * ⛔ Reads NOTHING directly. Every byte of environment arrives as `env`; every
 * byte of I/O goes through `seams`. That is what lets `--self-test` drive THIS
 * function — the shipping verdict loop — rather than a rehearsal of it.
 *
 * @param {object} opts
 * @param {Array<{name:string, requiredEnv:string[], run:Function, REMEDIES:object}>} [opts.arms]
 * @param {Record<string,string|undefined>} [opts.env]
 * @param {object} opts.seams               from `createSeams`
 * @param {number} [opts.armsFloor]         ⚠️ every self-test scenario states its OWN, so the
 *                                          MECHANISM is measured rather than today's constant
 * @param {string|null} [opts.onlyArm]      narrowed diagnostic; floors are NOT enforced
 * @param {string} [opts.manifestPath]      passed through to arms (plan 03's cron-drift oracle)
 * @param {string} [opts.functionsDir]      passed through to arms; the committed function snapshot
 *                                          `vault-absent` resolves callables against. UNDEFINED by
 *                                          default on purpose — the arm's own `FUNCTIONS_DIR`
 *                                          default then applies, so the live run can never be
 *                                          pointed somewhere else by omission here.
 * @param {boolean} [opts.recordContact]    whether this invocation writes the prober's own
 *                                          contact row (D-02). Defaults to `arms === ARMS` — the
 *                                          SHIPPING registry, by reference — so the CLI's live run
 *                                          and any self-test scenario that deliberately exercises
 *                                          the FULL registry get it "for free", while the self-test
 *                                          suite's many single-arm ISOLATION scenarios (which wire
 *                                          only the one transport that arm needs, never a full
 *                                          fetch+sql+ssh bundle) are unaffected by a step that is
 *                                          not what they are testing. Narrowed diagnostics are
 *                                          NEVER recorded regardless of this default — see below.
 * @param {(s:string)=>void} [opts.log]     the ONLY output channel; the self-test captures it
 */
export async function runProber({
  arms = ARMS,
  env = {},
  seams,
  armsFloor = ARMS_FLOOR,
  onlyArm = null,
  manifestPath = MANIFEST_PATH,
  functionsDir = undefined,
  recordContact = arms === ARMS,
  log = (s) => console.log(s),
} = {}) {
  const narrowed = Boolean(onlyArm);
  const scrub = makeScrubber(arms, env);
  const out = (line) => log(scrub(String(line)));

  const defects = [];
  const addDefect = (kind, arm, subject, detail, remedy = null) => {
    if (!DEFECT_KINDS.includes(kind)) throw new Error(`unknown defect kind ${kind}`);
    defects.push({
      kind,
      arm: arm || null,
      subject: subject || null,
      detail: scrub(String(detail)),
      remedy: remedy ? scrub(String(remedy)) : null,
    });
  };

  const selected = narrowed ? arms.filter((a) => a.name === onlyArm) : arms;
  if (narrowed && selected.length === 0) {
    addDefect(
      "measure-fail",
      onlyArm,
      null,
      `--arm names no registered arm; registered arms are: ${arms.map((a) => a.name).join(", ")}`,
    );
  }

  // -------------------------------------------------------------------------
  // (1) Credential gate (D-06). Names only, and an absent name BLOCKS the arm.
  // -------------------------------------------------------------------------
  const blocked = new Set();
  for (const arm of selected) {
    for (const name of arm.requiredEnv) {
      const value = env[name];
      const present = typeof value === "string" && value.length > 0;
      out(`credential: ${name} ${present ? "present" : "ABSENT"}`);
      if (!present) {
        blocked.add(arm.name);
        addDefect(
          "credential-absent",
          arm.name,
          name,
          `${name} is not set — this arm cannot measure, and a run that cannot measure is a failing run`,
          CREDENTIAL_REMEDIES[name] || DEFAULT_CREDENTIAL_REMEDY,
        );
      }
    }
  }

  // -------------------------------------------------------------------------
  // (2) Snapshot the seam tally. Read as a DELTA — never reset: this function
  //     does not own that counter, and must not, or the two tallies stop being
  //     two independent counts.
  // -------------------------------------------------------------------------
  const before = {
    fetch: seams.tally.fetch,
    sql: seams.tally.sql,
    ssh: seams.tally.ssh,
    byArm: { ...seams.tally.byArm },
  };

  // -------------------------------------------------------------------------
  // (3) Run every non-blocked arm. A throw is a `measure-fail` on that arm —
  //     never a silent pass, and never a reason to stop the other arms (D-04).
  // -------------------------------------------------------------------------
  let armsExecuted = 0;
  for (const arm of selected) {
    if (blocked.has(arm.name)) continue;
    armsExecuted += 1;
    try {
      await arm.run({ env, seams, log: out, addDefect, manifestPath, functionsDir });
    } catch (err) {
      const message = err && err.message ? err.message : String(err);
      addDefect(
        "measure-fail",
        arm.name,
        null,
        `${arm.name} threw: ${message}. The arm did not complete, so nothing it did or did not report is evidence.`,
      );
    }
  }

  const delta = {
    fetch: seams.tally.fetch - before.fetch,
    sql: seams.tally.sql - before.sql,
    ssh: seams.tally.ssh - before.ssh,
  };
  const seamInvocations = delta.fetch + delta.sql + delta.ssh;
  const tallyByArm = {};
  for (const arm of selected) {
    tallyByArm[arm.name] = (seams.tally.byArm[arm.name] || 0) - (before.byArm[arm.name] || 0);
  }
  const armsWithSeamActivity = selected.filter(
    (a) => !blocked.has(a.name) && (tallyByArm[a.name] || 0) >= 1,
  ).length;

  // -------------------------------------------------------------------------
  // (4) Floors — NOT enforced in a narrowed run, which never exits 0 anyway.
  // -------------------------------------------------------------------------
  if (narrowed) {
    out("");
    out("⚠️ NARROWED DIAGNOSTIC RUN (--arm): arm floors NOT enforced.");
    out("   This mode never exits 0, so it can never be mistaken for a passing gate.");
  } else if (arms.length < armsFloor) {
    addDefect(
      "floor",
      null,
      null,
      `ARMS_FLOOR regression: ${arms.length} registered arm(s) < floor ${armsFloor}. An arm that ` +
        `disappears must fail the run, not shrink the corpus quietly.`,
      "Register the missing arm(s) under scripts/prod-prober/arms/ and append them to ARMS. Lowering ARMS_FLOOR is a reviewed edit, never a fix.",
    );
  }

  // -------------------------------------------------------------------------
  // (5) Absurdity — applied in EVERY mode, narrowed included.
  // -------------------------------------------------------------------------
  for (const violation of absurdityViolations({ armsExecuted, seamInvocations, armsWithSeamActivity })) {
    addDefect("absurdity", null, null, violation);
  }

  // -------------------------------------------------------------------------
  // (5b) Record the prober's own contact (D-02/CTX-02) — deliberately AFTER
  //      the delta/seamInvocations/armsWithSeamActivity snapshot above and
  //      AFTER the absurdity check that reads it, so this write's own seam
  //      call is invisible to both: a run in which every arm is
  //      credential-blocked must still write this row, and counting it inside
  //      the arm delta would turn a credential outage into a false
  //      `armsExecuted === 0 && seamInvocations > 0` MEASURE_FAIL.
  //
  //      Skipped in a narrowed `--arm` diagnostic run: that run never exits 0
  //      and is not a cadence observation, so recording it would put a fresh
  //      contact row into PROD for a run that measured almost nothing. ALSO
  //      skipped whenever `recordContact` reads false — see its own doc above
  //      for why that is not a loophole in D-02: production and any full-
  //      registry self-test scenario both default it to true.
  // -------------------------------------------------------------------------
  let contactLine;
  if (narrowed || !recordContact) {
    contactLine = narrowed
      ? "contact: SKIPPED — narrowed --arm run is not a cadence observation"
      : "contact: SKIPPED — recordContact=false (not a full-registry run)";
  } else {
    const hadDefectsBeforeContact = defects.length > 0;
    const recorded = await recordProberContact({
      seams,
      log: out,
      addDefect,
      hadDefects: hadDefectsBeforeContact,
      env,
    });
    contactLine = recorded ? "contact: recorded" : "contact: NOT RECORDED";
  }

  // -------------------------------------------------------------------------
  // (6) + (7) The report. One shape, printed whether or not anything is wrong.
  // -------------------------------------------------------------------------
  out("");
  out(`arms: ${armsExecuted}/${arms.length}/${blocked.size}   (executed/registered/credential-blocked)`);
  out(`seam-invocations: ${seamInvocations}   (fetch ${delta.fetch} / sql ${delta.sql} / ssh ${delta.ssh})`);
  out(contactLine);
  out("");
  if (defects.length === 0) {
    out(
      narrowed
        ? "No defects in the narrowed scope."
        : "✅ No defects. Every registered arm ran and measured.",
    );
  } else {
    out(`❌ ${defects.length} defect(s):`);
    out("");
    out("  KIND                        ARM         SUBJECT");
    out("  --------------------------  ----------  --------------------------");
    for (const d of defects) {
      out(`  ${(d.kind + "                          ").slice(0, 26)}  ${((d.arm || "-") + "          ").slice(0, 10)}  ${d.subject || "-"}`);
      out(`      ${d.detail}`);
      if (d.remedy) out(`      remedy: ${d.remedy}`);
    }
  }

  return {
    armsRegistered: arms.length,
    armsExecuted,
    armsBlocked: blocked.size,
    seamInvocations,
    seamInvocationsByKind: delta,
    tallyByArm,
    narrowed,
    defects,
    exitCode: defects.length > 0 ? 1 : narrowed ? 2 : 0,
  };
}

// ---------------------------------------------------------------------------
// --self-test: prove every defect kind fires on its own fixture, and nowhere
// else, THROUGH the real `runProber` above.
//
// ⚠️ The `k/N` scenario headers are a COUNTED set. Before adding or removing a
// scenario, bump `SELF_TEST_SCENARIOS` in the SAME edit — a stale count makes
// this self-test lie about its own coverage. The count is asserted against the
// number of headers actually printed, and the headers are auto-numbered off
// that same counter, so the two can never disagree silently.
// ---------------------------------------------------------------------------

function expect(condition, message) {
  if (!condition) {
    console.error(`SELF-TEST FAIL: ${message}`);
    return false;
  }
  console.log(`  ok — ${message}`);
  return true;
}

/**
 * "no defect of these kinds" — the ONE spelling every ABSENCE assertion in
 * `selfTest()` uses.
 *
 * ⛔ NEVER spell an absence as a negated `defects.some(...)` with an inline
 * `kind === "<k>"`. The coverage extractor the plan-05 wiring test runs scans
 * `selfTest()`'s SOURCE — comments included — for `kind === "<k>"` and treats
 * every match as a kind the self-test EXERCISES. An absence proves only that a
 * kind did NOT appear, so crediting it would be a vacuity inside the
 * anti-vacuity harness: the kind would keep reading as covered after its one
 * POSITIVE assertion was renamed or deleted. Going through the kind LIST keeps
 * the extractor honest by construction rather than by each author remembering.
 */
function noDefectOfKind(defects, kinds, where = () => true) {
  const hit = defects.some((x) => kinds.includes(x.kind) && where(x));
  return hit === false;
}

/** Every pyapi06 kind — the absence list scenarios 8 and 11 assert against. */
const PYAPI06_KINDS = DEFECT_KINDS.filter((k) => k.startsWith("pyapi06-"));

/**
 * Every kind that is a VERDICT ABOUT PRODUCTION, as opposed to a finding about
 * the instrument (`credential-absent`, `measure-fail`, `floor`, `absurdity`).
 * The credential scenario asserts a BLOCKED arm produces none of these: a
 * blocked arm must not merely be quiet, it must be incapable of a verdict.
 */
const VERDICT_KINDS = DEFECT_KINDS.filter(
  (k) => !["credential-absent", "measure-fail", "floor", "absurdity"].includes(k),
);

/**
 * The whole environment a self-test scenario holds in its hand. Every value is
 * OBVIOUSLY synthetic and points at `.invalid`, the reserved TLD that can never
 * resolve — nothing here is a credential, and the scrubber scenario proves none
 * of these VALUES reaches a log line or a defect row.
 */
const SELFTEST_ENV = {
  ANALYTICS_BASE_URL: "https://analytics.selftest.invalid",
  ANALYTICS_SERVICE_KEY: "selftest-fixture-key-not-a-credential",
  PROBER_POOLER_URL: "postgresql://prober@pooler.selftest.invalid:5432/postgres",
  SUPABASE_DB_PASSWORD: "selftest-fixture-password-not-a-credential",
  RAILWAY_API_TOKEN: "selftest-fixture-railway-token-not-a-credential",
  // ⚠️ The three Railway identifiers are OBVIOUSLY synthetic AND deliberately
  // unlike the real ones, because `makeScrubber` replaces every requiredEnv
  // VALUE wherever it appears: a self-test environment naming itself
  // "production" would redact that word out of every line the scenarios read.
  RAILWAY_PROJECT_ID: "00000000-0000-4000-8000-000000000000",
  RAILWAY_MT5_SERVICE: "mt5-gateway-selftest",
  RAILWAY_ENVIRONMENT: "selftest-environment",
};

/** The hand-set `COMMENT ON DATABASE` marker the fixture SQL seam answers with. */
const FIXTURE_DB_MARKER = "quantalyze-fixture-db";

/**
 * The cron-drift FIXTURE manifest, used by every multi-arm scenario.
 *
 * ⛔ NOT `MANIFEST_PATH`. The real oracle at `scripts/prod-prober/cron-manifest.json`
 * is captured from PROD in plan 06 and does not exist yet; pointing the
 * self-test at it would make the harness depend on a file the repository is
 * deliberately without, and would make a real capture silently change what the
 * self-test measures.
 */
const SELFTEST_MANIFEST_PATH = join(FIXTURE_ROOT, "cron-drift", "manifest.json");

/**
 * A minimal manifest that lists an ACTIVE `prod_prober_dispatch` job, so the
 * cron-obs dispatch check is ARMED (Phase 280 review SFH-M1). Only the cron-obs
 * table entry and the dispatch hand scenario read it.
 */
const SELFTEST_ARMED_MANIFEST_PATH = join(FIXTURE_ROOT, "cron-obs", "manifest-dispatch-armed.json");

/**
 * Load a fixture. A MISSING fixture is a SELF-TEST FAIL, never a skip
 * (`scripts/lint-sql-gates.mjs:1307-1343` — the same rule, for the same
 * reason: a harness that quietly skips its own inputs measures nothing).
 */
function loadFixture(dir, name) {
  const path = join(FIXTURE_ROOT, dir, name);
  if (!existsSync(path)) {
    return {
      ok: false,
      reason: `${dir} fixture ${name} is MISSING at scripts/prod-prober/fixtures/${dir}/${name} — a missing fixture is a FAIL, never a skip`,
    };
  }
  try {
    return { ok: true, data: JSON.parse(readFileSync(path, "utf8")) };
  } catch (err) {
    return { ok: false, reason: `${dir} fixture ${name} is not parseable JSON: ${err.message}` };
  }
}

/**
 * A fetch implementation backed by a fixture. It resolves the LABEL from the
 * request the arm actually made — URL and headers — so the fixture also proves
 * the arm sent the three distinct requests it claims to send.
 */
function fixtureFetch(data, env) {
  return async (url, init) => {
    const headers = (init && init.headers) || {};
    const sent = headers["X-Service-Key"];
    let label;
    if (String(url).includes("/health")) label = "health";
    else if (sent === undefined) label = "absent";
    else if (sent === env.ANALYTICS_SERVICE_KEY) label = "keyed";
    else label = "wrong";
    const entry = data[label];
    if (!entry) {
      return {
        status: null,
        json: null,
        text: "",
        measureFail: `self-test: fixture carries no "${label}" entry`,
      };
    }
    return {
      status: entry.status === undefined ? null : entry.status,
      json: entry.json === undefined ? null : entry.json,
      text: JSON.stringify(entry.json === undefined ? null : entry.json),
      measureFail: entry.measureFail || null,
    };
  };
}

/**
 * Load a fixture that is RAW TEXT rather than JSON.
 *
 * The mt5 fixtures are `railway ssh` stdout transcripts — a connection banner
 * followed by the `PROBE {...}` line — because that is exactly what the seam
 * hands the arm. Storing them as JSON would pre-parse the very thing the arm's
 * line-scanner exists to do, and the banner is what proves the scanner does not
 * assume line 1. Same MISSING-is-a-FAIL rule as `loadFixture`.
 */
function loadFixtureText(dir, name) {
  const path = join(FIXTURE_ROOT, dir, name);
  if (!existsSync(path)) {
    return {
      ok: false,
      reason: `${dir} fixture ${name} is MISSING at scripts/prod-prober/fixtures/${dir}/${name} — a missing fixture is a FAIL, never a skip`,
    };
  }
  return { ok: true, data: readFileSync(path, "utf8") };
}

/** Deep-enough clone for fixture merging (fixtures are plain JSON). */
const clone = (o) => JSON.parse(JSON.stringify(o));

/**
 * An ssh runner backed by a committed `railway ssh` stdout transcript.
 *
 * ⚠️ The seam-level states — a non-zero CLI exit, and the prober's OWN timeout
 * — are OVERRIDES rather than fixtures on disk, because neither is a thing the
 * CLI printed: `status` and `timedOut` are properties of the SPAWN. Keeping
 * them here rather than inventing a fixture file for each is what stops a
 * "fixture" from being a fiction about what a transcript can contain.
 *
 * `capture`, when given, records the argv the arm actually built — which is how
 * the no-interpolation scenario proves what was SENT equals what is COMMITTED.
 */
function fixtureSsh({ stdout = "", status = 0, stderr = "", timedOut = false, measureFail = null, capture = null } = {}) {
  return async (argv) => {
    if (capture) capture.push(argv);
    return { status, stdout, stderr, timedOut, measureFail };
  };
}

/** The answer to both freshness reads when a bundle names none: one healthy key. */
const FRESHNESS_GREEN_DEFAULT = {
  scope: { derived: 1, withInputs: 1, withTerminal: 1 },
  rows: [
    {
      venue: "deribit",
      tag: "cccc0001",
      newestReturn: "2026-11-23",
      anchorNullReason: "",
      newestFlow: "2026-11-24",
      terminalDay: "2026-11-24",
      markDay: "2026-11-24",
      tinyDays: [],
      hasInputs: true,
    },
  ],
  // The strategy-mode read (Phase 246 plan 08): one fresh strategy (gap 0) whose
  // key tag is NOT the default key row's tag, so it is never suppressed by it.
  strategies: [{ tag: "ffff0000", keyTag: "ffff0010", keyNewest: "2026-11-23", strategyNewest: "2026-11-23" }],
};

/**
 * The answer to cron-obs's ops_staleness_check observer read when a bundle names
 * none (Phase 246 plan 06): three observer rows in 3h, no failed delivery, no
 * unreadable check. GREEN, so every existing bundle stays green without opting in.
 */
const OPS_STALENESS_GREEN_DEFAULT = { runs: 3, deliveryFailed: 0, deliveryUnreadable: 0 };

/** A psql-shaped OK answer. */
const sqlOk = (stdout) => ({ status: 0, stdout, stderr: "", timedOut: false, measureFail: null });

/**
 * A SQL runner backed by fixtures.
 *
 * ⚠️ IT RENDERS THE ANSWER THE WAY `psql` WOULD, with the SAME separators the
 * calling arm asked the real seam for — NULL as the empty string, one record per
 * separator. That is deliberate: it makes the fixture exercise the arm's PARSER
 * as well as its judgement, so a parser that silently desyncs on an empty field
 * or a multi-line command fails the self-test rather than being discovered in
 * production.
 *
 * The query is resolved by the TABLE it reads, not by a caller-supplied label,
 * so a scenario cannot accidentally answer the wrong question.
 *
 * @param {object} data
 * @param {{jobCount:number, rows:Array<Array<string>>}} [data.cronObs]
 * @param {string} [data.ttl]                 answer for TTL_SQL ("" = NULL/unset)
 * @param {object|string} [data.ledgerFanout]
 *                                            answer for LEDGER_FANOUT_SQL: any of
 *                                            {runs, errored, named, stuck,
 *                                            failureRows} over the GREEN default
 *                                            (3 runs, every count 0); a string
 *                                            is rendered RAW (the unparsable
 *                                            case); {measureFail} is a psql that
 *                                            could not run.
 * @param {object|string} [data.opsStaleness]
 *                                            answer for OPS_STALENESS_SQL: any of
 *                                            {runs, deliveryFailed,
 *                                            deliveryUnreadable} over the GREEN
 *                                            default (3, 0, 0); a string is
 *                                            rendered RAW (the unparsable case);
 *                                            {measureFail} is a psql that could
 *                                            not run.
 * @param {number|string|{measureFail:string}} [data.dispatchContacts]
 *                                            answer for DISPATCH_SQL (Phase 280
 *                                            review SFH-M1): the count of
 *                                            `trigger=pg_cron` contacts, default
 *                                            3 (healthy); a string is rendered
 *                                            RAW (the unparsable case).
 * @param {Array<object>} [data.cronJobRows]  answer for CRON_JOB_SQL
 * @param {string|null} [data.marker]         answer for DB_MARKER_SQL
 * @param {{scope:{derived:number,withInputs:number,withTerminal:number},
 *          rows:Array<{venue:string,tag:string,newestReturn:string,
 *          anchorNullReason:string,newestFlow:string,terminalDay:string,
 *          markDay:string,tinyDays:Array<string>,hasInputs:boolean}>}} [data.freshness]
 *                                            answer for FRESHNESS_SCOPE_SQL
 *                                            (scope, three integers) and
 *                                            FRESHNESS_KEYS_SQL (rows, nine
 *                                            columns; tinyDays rendered as a
 *                                            JSON array, hasInputs as t/f).
 *                                            Absent = GREEN (scope 1 1 1 and
 *                                            one healthy row), so every
 *                                            full-registry bundle stays green.
 *                                            Plan 233-04 modes: `scope` or `rows`
 *                                            as a STRING is rendered RAW (the
 *                                            unparsable case); `scope` as
 *                                            {measureFail} is a scope psql that
 *                                            could not run; `keysMeasureFail` is
 *                                            the same for the per-key read; a
 *                                            scope that disagrees with the rows
 *                                            is just a scope object that does.
 *                                            Phase 246 plan 08: `strategies`
 *                                            (array of {tag, keyTag, keyNewest,
 *                                            strategyNewest}) answers
 *                                            FRESHNESS_STRATEGIES_SQL, absent =
 *                                            the green default so every existing
 *                                            freshness fixture stays green;
 *                                            `strategiesScope` overrides the
 *                                            scope column (default: the array
 *                                            length); `strategiesMeasureFail`
 *                                            is a strategy psql that could not
 *                                            run; `strategies` as a STRING is
 *                                            rendered RAW.
 */
function fixtureSql(data) {
  return (query, opts = {}) => {
    const fieldSep = typeof opts.fieldSep === "string" ? opts.fieldSep : "\t";
    const recordSep = typeof opts.recordSep === "string" ? opts.recordSep : "\n";
    const q = String(query);

    if (q.includes("pg_net.ttl")) {
      if (data.ttlMeasureFail) {
        return { status: null, stdout: "", stderr: "", timedOut: false, measureFail: data.ttlMeasureFail };
      }
      return sqlOk(`${data.ttl === undefined ? "6 hours" : data.ttl}\n`);
    }

    if (q.includes("shobj_description")) {
      const marker = data.marker === undefined ? FIXTURE_DB_MARKER : data.marker;
      return sqlOk(marker === null ? "\n" : `${marker}\n`);
    }

    if (q.includes("net._http_response")) {
      const spec = data.cronObs || { jobCount: 0, rows: [] };
      const lines = [];
      if (!spec.rows || spec.rows.length === 0) {
        // The `probe` CTE guarantees ONE row even with no runs, carrying the
        // job count — that is what makes "not scheduled" distinguishable from
        // "scheduled and silent".
        lines.push([String(spec.jobCount), "", "", "", "", "", "", "", ""].join(fieldSep));
      } else {
        for (const row of spec.rows) lines.push([String(spec.jobCount), ...row].join(fieldSep));
      }
      return sqlOk(`${lines.join("\n")}\n`);
    }

    // cron-obs's ledger fan-out read (Phase 164.6). Resolved by BOTH tables it
    // names, before the generic `cron.job` branch below, which would otherwise
    // answer it with cron-drift's rows. The default is GREEN so every existing
    // bundle stays green without opting in.
    if (q.includes("job_run_details") && q.includes("ledger_refresh_fanout")) {
      const lf = data.ledgerFanout === undefined ? {} : data.ledgerFanout;
      if (typeof lf === "string") return sqlOk(lf);
      if (lf.measureFail) {
        return { status: null, stdout: "", stderr: "", timedOut: false, measureFail: lf.measureFail };
      }
      const v = { runs: 3, errored: 0, named: 0, stuck: 0, failureRows: 0, ...lf };
      return sqlOk(`${[v.runs, v.errored, v.named, v.stuck, v.failureRows].join(fieldSep)}\n`);
    }

    // cron-obs's dispatch-trigger count (Phase 280 review SFH-M1). It reads
    // `public.cron_runs`, so it MUST sit before the contact-write branch below.
    // Keyed on `->>'trigger'`, which only this SELECT contains (the contact
    // INSERT names 'trigger' as a jsonb_build_object key, never behind `->>`).
    // The default is a healthy 3 contacts, so every fixture stays green.
    if (q.includes("->>'trigger'")) {
      const dc = data.dispatchContacts === undefined ? 3 : data.dispatchContacts;
      if (typeof dc === "string") return sqlOk(dc);
      if (dc && dc.measureFail) {
        return { status: null, stdout: "", stderr: "", timedOut: false, measureFail: dc.measureFail };
      }
      return sqlOk(`${dc}\n`);
    }

    // cron-obs's ops_staleness_check observer read (Phase 246 plan 06). It reads
    // `public.cron_runs`, so it MUST sit before the contact-write branch below,
    // which would otherwise answer it with a bare "1". Keyed on `delivery_cause`,
    // a token only this statement contains. The default is GREEN.
    if (q.includes("delivery_cause")) {
      const os = data.opsStaleness === undefined ? {} : data.opsStaleness;
      if (typeof os === "string") return sqlOk(os);
      if (os.measureFail) {
        return { status: null, stdout: "", stderr: "", timedOut: false, measureFail: os.measureFail };
      }
      const v = { ...OPS_STALENESS_GREEN_DEFAULT, ...os };
      return sqlOk(`${[v.runs, v.deliveryFailed, v.deliveryUnreadable].join(fieldSep)}\n`);
    }

    // The prober's own contact write (D-02) — see recordProberContact and
    // CONTACT_INSERT_SQL above. Distinct substring from "cron.job" (a period,
    // never present in "cron_runs") so the two branches cannot collide.
    // `data.contact` is undefined by default in every EXISTING fixture bundle
    // (allGreenSeams and its siblings), and the default here is SUCCESS — a
    // full-registry green scenario stays green without every existing caller
    // having to opt in.
    if (q.includes("public.cron_runs")) {
      const c = data.contact || {};
      if (c.measureFail) {
        return { status: null, stdout: "", stderr: "", timedOut: false, measureFail: c.measureFail };
      }
      if (typeof c.status === "number" && c.status !== 0) {
        return { status: c.status, stdout: "", stderr: c.stderr || "", timedOut: false, measureFail: `psql exited ${c.status}` };
      }
      const rows = typeof c.rows === "number" ? c.rows : 1;
      return sqlOk(rows <= 0 ? "" : Array(rows).fill("1").join("\n") + "\n");
    }

    // The freshness arm's strategy-mode read (Phase 246 plan 08). Keyed on
    // `public.strategies`, a token only this statement contains, and it MUST sit
    // BEFORE the branch below because this statement ALSO names
    // `csv_daily_returns` and would otherwise be answered with the per-key rows.
    if (q.includes("public.strategies")) {
      const fr = data.freshness === undefined ? FRESHNESS_GREEN_DEFAULT : data.freshness;
      if (fr.strategiesMeasureFail) {
        return { status: null, stdout: "", stderr: "", timedOut: false, measureFail: fr.strategiesMeasureFail };
      }
      const strategies = fr.strategies === undefined ? FRESHNESS_GREEN_DEFAULT.strategies : fr.strategies;
      if (typeof strategies === "string") return sqlOk(strategies);
      const scope = typeof fr.strategiesScope === "number" ? fr.strategiesScope : strategies.length;
      const lines = strategies.map((r) =>
        [r.tag, r.keyTag, r.keyNewest, r.strategyNewest, String(scope)].join(fieldSep),
      );
      return sqlOk(lines.length === 0 ? "" : `${lines.join("\n")}\n`);
    }

    // The freshness arm's two reads (phase 233). Resolved BEFORE the generic
    // `cron.job` branch, by the table only the per-key statement reads
    // (`csv_daily_returns`) first and by `compute_jobs` second. Neither
    // statement contains an earlier branch's substring. The default is GREEN.
    if (q.includes("csv_daily_returns") || q.includes("compute_jobs")) {
      const fr = data.freshness === undefined ? FRESHNESS_GREEN_DEFAULT : data.freshness;
      if (q.includes("csv_daily_returns")) {
        if (fr.keysMeasureFail) {
          return { status: null, stdout: "", stderr: "", timedOut: false, measureFail: fr.keysMeasureFail };
        }
        if (typeof fr.rows === "string") return sqlOk(fr.rows);
        const lines = fr.rows.map((r) =>
          [
            r.venue,
            r.tag,
            r.newestReturn,
            r.anchorNullReason,
            r.newestFlow,
            r.terminalDay,
            r.markDay,
            JSON.stringify(r.tinyDays),
            r.hasInputs ? "t" : "f",
          ].join(fieldSep),
        );
        return sqlOk(lines.length === 0 ? "" : `${lines.join("\n")}\n`);
      }
      if (typeof fr.scope === "string") return sqlOk(fr.scope);
      if (fr.scope.measureFail) {
        return { status: null, stdout: "", stderr: "", timedOut: false, measureFail: fr.scope.measureFail };
      }
      return sqlOk(`${[fr.scope.derived, fr.scope.withInputs, fr.scope.withTerminal].join(fieldSep)}\n`);
    }

    if (q.includes("cron.job")) {
      const rows = data.cronJobRows || [];
      // ⚠️ THE TRAILING `total` COLUMN IS PART OF THE ANSWER psql WOULD GIVE —
      // `CRON_JOB_SQL` carries `count(*) OVER () AS total`, so every record
      // renders it, LAST. `cronJobTotal` lets a scenario render a count that
      // DISAGREES with the rows (the truncated-read case), which is the only
      // way to drive the completeness guard without a fragment.
      const total = typeof data.cronJobTotal === "number" ? data.cronJobTotal : rows.length;
      const rendered = rows.map((r) =>
        [
          String(r.jobid),
          r.jobname,
          r.schedule,
          r.active === true || r.active === "t" ? "t" : "f",
          r.database,
          r.username,
          r.command,
          String(total),
        ].join(fieldSep),
      );
      // psql prints the record separator AFTER every record, last one included.
      return sqlOk(rendered.length === 0 ? "" : `${rendered.join(recordSep)}${recordSep}`);
    }

    return {
      status: null,
      stdout: "",
      stderr: "",
      timedOut: false,
      measureFail: `self-test: fixtureSql has no answer for this query`,
    };
  };
}

/**
 * THE PER-ARM ISOLATION TABLE. Plans 03 and 04 EXTEND this array; they do not
 * re-invent the loop below it.
 *
 * Each entry declares one green fixture (which must produce zero defects) and
 * one red fixture per defect kind the arm can raise (each of which must produce
 * EXACTLY ONE defect, of exactly that kind, on exactly that arm, carrying that
 * arm's remedy). A fixture named here and missing from disk is a SELF-TEST
 * FAIL, never a skip — the same rule, for the same reason, as
 * `scripts/lint-sql-gates.mjs:1307-1343`.
 *
 * ⚠️ `greenSeamCalls` is the arm's own request count, asserted on the green
 * run. It is what would catch an arm that quietly stopped issuing one of its
 * requests while still reporting no defects.
 *
 * ⚠️ `kinds` is the SET of defect kinds this entry's red fixtures must cover,
 * asserted as a SET rather than a count — one kind may need two red fixtures
 * (cron-obs raises `cron-no-observation` from two different causes) and one
 * fixture never covers two kinds. It is declared PER ENTRY because defect kinds
 * are NOT arm-name-prefixed outside pyapi06: `cron-no-observation` belongs to
 * `cron-obs`, and no prefix rule can know that. When omitted it defaults to the
 * `<arm>-` prefix filter, which is what pyapi06 uses.
 *
 * ⚠️ `makeSeams` is per entry because the arms do not share a transport: pyapi06
 * is four HTTP GETs, the cron arms are psql, mt5 is one `railway ssh`. Each
 * entry builds the seam bundle its own fixture drives, so the loop below stays
 * transport-agnostic.
 *
 * ⚠️ `load` is per entry for the same reason one layer down: the mt5 fixtures
 * are RAW TEXT transcripts, not JSON. It defaults to `loadFixture`.
 */
const ARM_FIXTURE_TABLE = [
  {
    arm: PYAPI06_ARM,
    fixtureDir: "pyapi06",
    green: "ok.json",
    greenSeamCalls: 4,
    makeSeams: (data) => createSeams({ fetchImpl: fixtureFetch(data, SELFTEST_ENV) }),
    red: {
      "keyed-401.json": "pyapi06-keyed-refused",
      "absent-200.json": "pyapi06-absent-accepted",
      "absent-401-uncoded.json": "pyapi06-absent-uncoded",
      "wrong-key-200.json": "pyapi06-wrong-key-accepted",
      "health-degraded.json": "pyapi06-health-degraded",
    },
  },
  {
    arm: CRON_OBS_MOD.ARM,
    fixtureDir: "cron-obs",
    green: "ok.json",
    // TTL_SQL + CRON_OBS_SQL + LEDGER_FANOUT_SQL + OPS_STALENESS_SQL. The TTL
    // read is not optional decoration: it is what clamps the scan window, so an
    // arm that stopped issuing it would silently stop honouring pg_net's
    // pruning. The third is the ledger fan-out's failed-run read (Phase 164.6).
    // The fourth is the ops_staleness_check observer-row read (Phase 246 plan 06).
    //
    // Phase 280 review SFH-M1: a FIFTH read, DISPATCH_SQL, because this entry runs
    // against the ARMED self-test manifest below (the committed manifest has no
    // active prod_prober_dispatch job, so the check is disarmed there and a real
    // run issues four).
    greenSeamCalls: 5,
    manifestPath: SELFTEST_ARMED_MANIFEST_PATH,
    kinds: [
      "cron-no-observation",
      "cron-non-2xx",
      "cron-transport-error",
      "cron-ledger-fanout-failed",
      "cron-ledger-fanout-stuck",
      "cron-ledger-fanout-absent",
      "cron-ledger-fanout-candidate-failed",
      "cron-body-failed",
      "cron-body-unreadable",
      "cron-body-allocator-failed",
      "cron-ops-staleness-absent",
      "cron-ops-staleness-delivery-failed",
      "prober-dispatch-silent",
    ],
    makeSeams: (data) =>
      createSeams({
        sqlRunner: fixtureSql({
          cronObs: data,
          ttl: data.ttl,
          ledgerFanout: data.ledgerFanout,
          opsStaleness: data.opsStaleness,
          dispatchContacts: data.dispatchContacts,
        }),
        clock: () => new Date(data.now),
      }),
    red: {
      "401.json": "cron-non-2xx",
      // TWO fixtures, ONE kind, two DIFFERENT causes: a run whose response row
      // is absent, and a window with no run at all. Both are "nothing was
      // observed", and both must fire — the second is the one a `count(*) > 0`
      // style check would miss entirely.
      "no-response.json": "cron-no-observation",
      "no-runs.json": "cron-no-observation",
      "timed-out.json": "cron-transport-error",
      // Phase 164.6: an otherwise GREEN window (the match_engine_cron rows of
      // ok.json) in which one ledger fan-out run ended in the fan-out's error.
      "ledger-fanout-failed.json": "cron-ledger-fanout-failed",
      // Phase 164.6 round 2: the same green window, one fault each. A run
      // hung past 30 minutes; fewer than 2 runs in 3h; a committed
      // candidate_enqueue_failed row in the last 21h.
      "ledger-fanout-stuck.json": "cron-ledger-fanout-stuck",
      "ledger-fanout-too-few-runs.json": "cron-ledger-fanout-absent",
      "ledger-fanout-failure-rows.json": "cron-ledger-fanout-candidate-failed",
      // Phase 246 (ALRT-08): ok.json's window, the newest run answering 200
      // with a failing status, and with no readable status.
      "body-failed.json": "cron-body-failed",
      "body-unreadable.json": "cron-body-unreadable",
      // Phase 280 (OPSA-05): the same window, the newest run answering 200 with
      // `partial` and failed 2 (the founder's 2026-12-07 any-failure rule).
      "body-allocator-failed-partial.json": "cron-body-allocator-failed",
      // Two fixtures, one kind: the `ok` twin (precedent: no-response.json and
      // no-runs.json both map to cron-no-observation).
      "body-allocator-failed-ok.json": "cron-body-allocator-failed",
      // Phase 280 review WR-02: the third twin, `disabled` with failed 1 (a
      // mid-run kill-switch flip answers `disabled` with the live counters).
      "body-allocator-failed-disabled.json": "cron-body-allocator-failed",
      // Phase 246 plan 06 (ALRT-05): the same green window, one fault each in
      // ops_staleness_check's own observer rows: too few rows in 3h, and one
      // row in the last 11h naming a failed delivery.
      "ops-staleness-absent.json": "cron-ops-staleness-absent",
      "ops-staleness-delivery-failed.json": "cron-ops-staleness-delivery-failed",
      // Phase 280 review SFH-M1: the same green window against the ARMED manifest,
      // with one pg_cron contact in 3h (the schedule fallback's do not count).
      "dispatch-silent.json": "prober-dispatch-silent",
    },
  },
  {
    arm: CRON_DRIFT_MOD.ARM,
    fixtureDir: "cron-drift",
    green: "prod-ok.json",
    // DB_MARKER_SQL + CRON_JOB_SQL. The marker read is not decoration: it is
    // the ONLY thing that establishes which database this reading came from,
    // since current_database() is `postgres` on every Supabase project.
    greenSeamCalls: 2,
    kinds: ["cron-drift"],
    manifestPath: SELFTEST_MANIFEST_PATH,
    makeSeams: (data) => createSeams({ sqlRunner: fixtureSql({ cronJobRows: data }) }),
    red: {
      // MANY fixtures, ONE kind, each with a DIFFERENT cause. `cron-drift` is
      // not one kind per fixture: every one of them has the same two readings
      // and the same remedy pair, and splitting them would multiply the defect
      // vocabulary without changing what an operator does. What must NOT
      // collapse is the DETAIL, so the extra/missing pair is asserted to name
      // its job below.
      //
      // ⛔ No count is written here on purpose (SR-07). This map is appended to
      // by design — the `-changed` rows below arrived a phase after the rest —
      // and a hand-typed numeral in a comment beside a growing literal is a
      // fact that rots on the very next line added.
      "prod-extra-job.json": "cron-drift",
      "prod-missing-job.json": "cron-drift",
      "prod-schedule-moved.json": "cron-drift",
      "prod-active-flipped.json": "cron-drift",
      "prod-zero-rows.json": "cron-drift",
      "prod-duplicate-jobname.json": "cron-drift",
      // CR-01: the ROLE a job executes as and the DATABASE it runs in. One
      // fixture each, so the neuter that darkens one comparison reddens
      // exactly one scenario.
      "prod-username-changed.json": "cron-drift",
      "prod-database-changed.json": "cron-drift",
    },
  },
  {
    arm: MT5_MOD.ARM,
    fixtureDir: "mt5",
    green: "ok.txt",
    // ONE railway ssh spawn. The whole probe is a single round-trip by design:
    // every extra call into the container is another thing that can wedge the
    // terminal this arm exists to observe.
    greenSeamCalls: 1,
    // ⚠️ FIVE kinds, not six. `mt5-probe-timeout` is deliberately NOT in this
    // table: it is a property of the SPAWN (the prober's own 120 s budget
    // elapsed), so there is no stdout a transcript could contain that would
    // produce it. It gets its own scenario below, with its own by-name
    // assertion and an explicit absence check against the terminal's -10005 —
    // which is the boundary MT5-WEDGE-OBS-01 turns on.
    kinds: [
      "mt5-no-ipc",
      "mt5-ipc-timeout",
      "mt5-not-authorized",
      "mt5-ssh-transport",
      "mt5-terminal-error",
    ],
    load: loadFixtureText,
    makeSeams: (text) => createSeams({ sshRunner: fixtureSsh({ stdout: text }) }),
    red: {
      "10004.txt": "mt5-no-ipc",
      "10005.txt": "mt5-ipc-timeout",
      // ONE code, ONE cause, ONE remedy — which is exactly why it is NOT in the
      // catch-all below: the residual's remedy sends the reader to an error
      // table, and for -6 that lookup IS the defect (phase 164.8.3).
      "6.txt": "mt5-not-authorized",
      "no-probe-line.txt": "mt5-ssh-transport",
      // TWO fixtures, ONE kind, two different causes on the same side of the
      // bridge: initialize() failing with a NON-IPC code, and initialize()
      // succeeding while terminal_info() returns null. Both mean "the bridge
      // answered and the terminal is the problem", so both carry the same
      // remedy — and neither may be reported as an IPC state.
      "init-false-other.txt": "mt5-terminal-error",
      "terminal-info-null.txt": "mt5-terminal-error",
    },
  },
  {
    arm: FRESHNESS_MOD.ARM,
    fixtureDir: "freshness",
    green: "ok.json",
    // FRESHNESS_SCOPE_SQL + FRESHNESS_KEYS_SQL + FRESHNESS_STRATEGIES_SQL (the
    // third read, Phase 246 plan 08, always issued). The judge compares stored
    // days and never reads the clock, so no `clock` is needed.
    greenSeamCalls: 3,
    makeSeams: (data) => createSeams({ sqlRunner: fixtureSql({ freshness: data }) }),
    red: {
      // The held-back series end: ONE key, ONE cause (a gap over the bound with
      // no stated day and no anchor reason).
      "stale.json": "freshness-stale",
      // The empty scope: zero derived keys is a page, never a pass.
      "no-scope.json": "freshness-no-scope",
      // The day-by-day rule: a reason covering only some gap days does not
      // count, and the bound is a boundary (gap 3 pages; ok.json's gap 2 does not).
      "partial-cover.json": "freshness-stale",
      "bound-plus-one.json": "freshness-stale",
      // Strategy mode (Phase 246 plan 08, RULE-STRAT): a strategy whose newest
      // strategy-mode day trails its key's newest key-mode day by bound plus one.
      "strategy-trails-key.json": "freshness-stale",
      // The bound absorbs the trailing days: a gap day just outside that window
      // still pages (ok.json carries the sibling stated through that day).
      "tail-edge-uncovered.json": "freshness-stale",
    },
  },
];

/** The kinds an entry's red fixtures must cover. See the table's docblock. */
function entryKinds(entry) {
  return entry.kinds || DEFECT_KINDS.filter((k) => k.startsWith(`${entry.arm.name}-`));
}

/**
 * Seams that answer EVERY registered arm's green fixture at once.
 *
 * Needed by the credential scenario, which must run the WHOLE registry with one
 * name removed and then assert that the OTHER arms still executed and still
 * measured. Without a multi-arm seam bundle that scenario could only ever prove
 * "the blocked arm was blocked", never "and nothing else was".
 *
 * @returns {{ok: true, seams: object}|{ok: false, reason: string}}
 */
function allGreenSeams() {
  const pyapi06 = loadFixture("pyapi06", "ok.json");
  if (!pyapi06.ok) return pyapi06;
  const cronObs = loadFixture("cron-obs", "ok.json");
  if (!cronObs.ok) return cronObs;

  const cronJob = loadFixture("cron-drift", "prod-ok.json");
  if (!cronJob.ok) return cronJob;

  const mt5 = loadFixtureText("mt5", "ok.txt");
  if (!mt5.ok) return mt5;

  const freshness = loadFixture("freshness", "ok.json");
  if (!freshness.ok) return freshness;

  const sqlData = {
    cronObs: cronObs.data,
    ttl: cronObs.data.ttl,
    cronJobRows: cronJob.data,
    freshness: freshness.data,
  };
  return {
    ok: true,
    seams: createSeams({
      fetchImpl: fixtureFetch(pyapi06.data, SELFTEST_ENV),
      sqlRunner: fixtureSql(sqlData),
      sshRunner: fixtureSsh({ stdout: mt5.data }),
      clock: () => new Date(cronObs.data.now),
    }),
  };
}

export async function selfTest() {
  /**
   * A BY-NAME assertion for every kind the table above can expect, spelled with a
   * literal `kind === "<k>"`.
   *
   * Two jobs, and the second is why the map is MANDATORY rather than decorative:
   *
   *  1. The plan-05 coverage extractor reads `selfTest()`'s SOURCE for
   *     `kind === "<k>"` and reports any `DEFECT_KINDS` entry it cannot find
   *     there as UNCOVERED. The table loop asserts through a variable
   *     (`d.kind === expected`), which the extractor cannot see, so a
   *     table-driven harness would silently read as covering nothing.
   *  2. The literal here is spelled INDEPENDENTLY of the table's mapping. The
   *     loop asserts both, so a typo in one and not the other fails loudly
   *     instead of quietly asserting on a kind that can never be reported.
   *
   * ⛔ The loop FAILS when a red fixture names a kind with no entry here. Adding
   * a fixture without its by-name assertion is therefore impossible, rather than
   * merely discouraged.
   */
  const KIND_ASSERTIONS = {
    "pyapi06-keyed-refused": (d) => d.kind === "pyapi06-keyed-refused",
    "pyapi06-absent-accepted": (d) => d.kind === "pyapi06-absent-accepted",
    "pyapi06-absent-uncoded": (d) => d.kind === "pyapi06-absent-uncoded",
    "pyapi06-wrong-key-accepted": (d) => d.kind === "pyapi06-wrong-key-accepted",
    "pyapi06-health-degraded": (d) => d.kind === "pyapi06-health-degraded",
    "cron-no-observation": (d) => d.kind === "cron-no-observation",
    "cron-non-2xx": (d) => d.kind === "cron-non-2xx",
    "cron-transport-error": (d) => d.kind === "cron-transport-error",
    "cron-ledger-fanout-failed": (d) => d.kind === "cron-ledger-fanout-failed",
    "cron-ledger-fanout-stuck": (d) => d.kind === "cron-ledger-fanout-stuck",
    "cron-ledger-fanout-absent": (d) => d.kind === "cron-ledger-fanout-absent",
    "cron-ledger-fanout-candidate-failed": (d) => d.kind === "cron-ledger-fanout-candidate-failed",
    "cron-body-failed": (d) => d.kind === "cron-body-failed",
    "cron-body-unreadable": (d) => d.kind === "cron-body-unreadable",
    "cron-body-allocator-failed": (d) => d.kind === "cron-body-allocator-failed",
    "prober-dispatch-silent": (d) => d.kind === "prober-dispatch-silent",
    "cron-ops-staleness-absent": (d) => d.kind === "cron-ops-staleness-absent",
    "cron-ops-staleness-delivery-failed": (d) => d.kind === "cron-ops-staleness-delivery-failed",
    "cron-drift": (d) => d.kind === "cron-drift",
    "cron-secret-in-command": (d) => d.kind === "cron-secret-in-command",
    "manifest-invalid": (d) => d.kind === "manifest-invalid",
    "mt5-no-ipc": (d) => d.kind === "mt5-no-ipc",
    "mt5-ipc-timeout": (d) => d.kind === "mt5-ipc-timeout",
    "mt5-not-authorized": (d) => d.kind === "mt5-not-authorized",
    "mt5-ssh-transport": (d) => d.kind === "mt5-ssh-transport",
    "mt5-terminal-error": (d) => d.kind === "mt5-terminal-error",
    "freshness-no-scope": (d) => d.kind === "freshness-no-scope",
    "freshness-stale": (d) => d.kind === "freshness-stale",
    // ⚠️ Not reachable from the fixture table (see the mt5 entry's `kinds`
    // note) — its scenario applies this entry by hand, for the same reason the
    // table-driven ones do: the plan-05 coverage extractor reads THIS source
    // for literal `kind === "<k>"` comparisons and can see nothing else.
    "mt5-probe-timeout": (d) => d.kind === "mt5-probe-timeout",
  };

  const captured = [];
  const quiet = (line) => captured.push(line);
  let pass = true;
  let printed = 0;
  // Headers are AUTO-NUMBERED off the same counter the completeness assertion
  // reads, so the printed `k/N` can never disagree with the number of
  // scenarios that actually ran. Adding a scenario without bumping
  // SELF_TEST_SCENARIOS fails the run at the tail of this function; that
  // assertion is the control, the number in the header is the display.
  const scenario = (title) => {
    printed += 1;
    console.log("");
    console.log(`=== SELF-TEST ${printed}/${SELF_TEST_SCENARIOS}: ${title} ===`);
  };

  const green = loadFixture("pyapi06", "ok.json");

  // -------------------------------------------------------------------------
  // Scenarios 1-6 — THE PER-ARM ISOLATION LOOP over ARM_FIXTURE_TABLE.
  //
  // Green fixture: zero defects, the arm's FULL request count, the ✅ line, and
  // a REMEDIES sanity check. Then one red fixture per kind: EXACTLY ONE defect,
  // of that kind (asserted twice — once against the table, once by name through
  // KIND_ASSERTIONS, which are spelled independently), on that arm, carrying
  // that arm's remedy, and NOTHING of any other kind.
  //
  // Plans 03 and 04 add a table ENTRY and its KIND_ASSERTIONS; this loop does
  // not change.
  // -------------------------------------------------------------------------
  for (const entry of ARM_FIXTURE_TABLE) {
    const arm = entry.arm;
    const armKinds = entryKinds(entry);

    // JSON by default; the mt5 entry declares the raw-text loader.
    const load = entry.load || loadFixture;

    scenario(`${arm.name} GREEN fixture (${entry.green}) — the control`);
    const g = load(entry.fixtureDir, entry.green);
    if (!g.ok) {
      pass = expect(false, g.reason) && pass;
    } else {
      const lines = [];
      const seams = entry.makeSeams(g.data);
      const r = await runProber({
        arms: [arm],
        env: { ...SELFTEST_ENV },
        seams,
        armsFloor: 1,
        manifestPath: entry.manifestPath,
        log: (s) => lines.push(s),
      });
      // Over EVERY key of the arm's REMEDIES, not just the kinds this entry's
      // red fixtures cover — a kind whose remedy is missing or duplicated is a
      // defect whether or not this table happens to exercise it.
      const remedyKinds = Object.keys(arm.REMEDIES || {});
      const remedies = remedyKinds.map((k) => arm.REMEDIES[k]);
      pass =
        expect(r.exitCode === 0, `${entry.green} exits 0 (got ${r.exitCode}; defects ${JSON.stringify(r.defects)})`) &&
        expect(r.defects.length === 0, `${entry.green} produces ZERO defects (got ${r.defects.length})`) &&
        expect(r.armsExecuted === 1, `the green run executed ${arm.name} (armsExecuted ${r.armsExecuted})`) &&
        expect(r.armsBlocked === 0, `nothing was credential-blocked (armsBlocked ${r.armsBlocked})`) &&
        expect(
          r.seamInvocations === entry.greenSeamCalls,
          `the arm issued all ${entry.greenSeamCalls} of its requests (got ${r.seamInvocations}) — an arm that quietly stopped issuing one would still report no defects`,
        ) &&
        expect(
          r.tallyByArm[arm.name] === entry.greenSeamCalls,
          `and all ${entry.greenSeamCalls} are attributed to ${arm.name} (got ${r.tallyByArm[arm.name]})`,
        ) &&
        expect(
          lines.includes("✅ No defects. Every registered arm ran and measured."),
          "the green run prints the ✅ no-defects line",
        ) &&
        expect(
          (() => {
            // SET equality, not counts: one kind may legitimately need two red
            // fixtures (two different causes), but a kind with NO red fixture,
            // or a red fixture naming a kind the entry does not declare, is the
            // defect this asserts against.
            const declared = [...new Set(armKinds)].sort();
            const covered = [...new Set(Object.values(entry.red))].sort();
            return JSON.stringify(declared) === JSON.stringify(covered);
          })(),
          `every kind this entry declares has a red fixture and every red fixture names a declared kind (declared [${armKinds.join(", ")}] vs covered [${[...new Set(Object.values(entry.red))].join(", ")}])`,
        ) &&
        expect(
          remedyKinds.every((k) => DEFECT_KINDS.includes(k)),
          `every key of ${arm.name}.REMEDIES is a registered DEFECT_KIND (${remedyKinds.join(", ")})`,
        ) &&
        expect(
          remedies.length > 0 && remedies.every((s) => typeof s === "string" && s.length >= 40),
          `every ${arm.name} kind carries a REMEDIES entry of at least 40 chars — a defect row that says what broke but not what to do is an alert nobody acts on`,
        ) &&
        expect(
          new Set(remedies).size === remedies.length,
          `no two ${arm.name} remedies are the same string — two kinds with one remedy is two kinds pretending to be one`,
        ) &&
        pass;
      console.log(`  [recorded] ${lines.find((l) => l.startsWith("arms: "))}`);
      console.log(`  [recorded] ${lines.find((l) => l.startsWith("seam-invocations: "))}`);
    }

    for (const [fixture, expectedKind] of Object.entries(entry.red)) {
      scenario(`${expectedKind} fires on ${fixture}, and NOTHING else does`);
      const byName = KIND_ASSERTIONS[expectedKind];
      if (!byName) {
        pass =
          expect(
            false,
            `no by-name assertion is registered in KIND_ASSERTIONS for ${expectedKind} — the plan-05 coverage extractor reads literal kind comparisons out of this function's source and would report it UNCOVERED`,
          ) && pass;
        continue;
      }
      const fx = load(entry.fixtureDir, fixture);
      if (!fx.ok) {
        pass = expect(false, fx.reason) && pass;
        continue;
      }
      const seams = entry.makeSeams(fx.data);
      const r = await runProber({
        arms: [arm],
        env: { ...SELFTEST_ENV },
        seams,
        armsFloor: 1,
        manifestPath: entry.manifestPath,
        log: quiet,
      });
      const d = r.defects[0] || {};
      pass =
        expect(r.exitCode === 1, `${fixture} exits 1 (got ${r.exitCode})`) &&
        expect(
          r.defects.length === 1,
          `${fixture} ISOLATES exactly one defect (got ${r.defects.length}: ${r.defects.map((x) => x.kind).join(", ")})`,
        ) &&
        expect(d.kind === expectedKind, `the defect kind is ${expectedKind} (got ${d.kind})`) &&
        expect(
          byName(d),
          `the independently spelled KIND_ASSERTIONS entry for ${expectedKind} agrees — a typo in one spelling and not the other fails here`,
        ) &&
        expect(d.arm === arm.name, `the defect is attributed to ${arm.name} (got ${d.arm})`) &&
        expect(
          typeof d.remedy === "string" && d.remedy.length > 0 && d.remedy === arm.REMEDIES[expectedKind],
          `the defect carries ${arm.name}.REMEDIES[${JSON.stringify(expectedKind)}]`,
        ) &&
        expect(
          noDefectOfKind(r.defects, DEFECT_KINDS.filter((k) => k !== expectedKind)),
          `ABSENCE calibration: nothing of the other ${DEFECT_KINDS.length - 1} kinds fired — spelled through the kind LIST so the extractor cannot credit it as coverage`,
        ) &&
        pass;
    }
  }

  // -------------------------------------------------------------------------
  scenario("TWO faults in ONE run both reach the table (D-04; OPS-08-F8 not reproduced)");
  // -------------------------------------------------------------------------
  {
    const a = loadFixture("pyapi06", "absent-200.json");
    const h = loadFixture("pyapi06", "health-degraded.json");
    if (!a.ok || !h.ok) {
      pass = expect(false, (a.ok ? h.reason : a.reason)) && pass;
    } else {
      const merged = clone(a.data);
      merged.health = clone(h.data.health);
      const seams = createSeams({ fetchImpl: fixtureFetch(merged, SELFTEST_ENV) });
      const r = await runProber({
        arms: [PYAPI06_ARM],
        env: { ...SELFTEST_ENV },
        seams,
        armsFloor: 1,
        log: quiet,
      });
      pass =
        expect(r.exitCode === 1, `the two-fault run exits 1 (got ${r.exitCode})`) &&
        expect(r.defects.length === 2, `BOTH faults are reported, not just the first (got ${r.defects.length}: ${r.defects.map((x) => x.kind).join(", ")})`) &&
        expect(r.defects.some((x) => x.kind === "pyapi06-absent-accepted"), "the FIRST fault is in the table") &&
        expect(r.defects.some((x) => x.kind === "pyapi06-health-degraded"), "the SECOND fault is in the table — the run did not stop at the first") &&
        expect(r.seamInvocationsByKind.fetch === 4, `all four requests were still issued after the first fault (got ${r.seamInvocationsByKind.fetch})`) &&
        pass;
    }
  }

  // -------------------------------------------------------------------------
  // Phase 164.6 round 2 (review N5 / IN-03 / N4). The cron-obs ledger fan-out
  // step's own guards, which the isolation loop cannot reach: its measure-fail
  // paths carry no remedy, and the always-run rule needs TWO defects at once.
  // Each is built on ok.json's green match_engine_cron window, so any defect
  // beyond the expected ones is the step misbehaving.
  // -------------------------------------------------------------------------
  {
    const okFx = loadFixture("cron-obs", "ok.json");
    const LF_JOB = CRON_OBS_MOD.LEDGER_FANOUT_JOB;
    const runCronObs = async (overrides) => {
      const data = { ...clone(okFx.data), ...overrides };
      const seams = createSeams({
        sqlRunner: fixtureSql({
          cronObs: data,
          ttl: data.ttl,
          ttlMeasureFail: data.ttlMeasureFail,
          ledgerFanout: data.ledgerFanout,
          opsStaleness: data.opsStaleness,
        }),
        clock: () => new Date(data.now),
      });
      // ⭐ Phase 280 review round 2 CR-01: an explicit FIXTURE manifest (no
      // dispatch job), never the committed one. Go-live Step 2 commits an
      // active prod_prober_dispatch row to the committed manifest, and a
      // default here would arm the dispatch check and change the seam count.
      return runProber({ arms: [CRON_OBS_MOD.ARM], env: { ...SELFTEST_ENV }, seams, armsFloor: 1, manifestPath: SELFTEST_MANIFEST_PATH, log: quiet });
    };
    const onlyLfMeasureFail = (r, label) =>
      expect(r.exitCode === 1, `${label}: exits 1 (got ${r.exitCode})`) &&
      expect(r.defects.length === 1, `${label}: exactly one defect (got ${r.defects.length}: ${r.defects.map((x) => x.kind).join(", ")})`) &&
      expect(r.defects[0] && r.defects[0].kind === "measure-fail", `${label}: the defect is a measure-fail, never zero failures (got ${r.defects[0] && r.defects[0].kind})`) &&
      expect(r.defects[0] && r.defects[0].subject === LF_JOB, `${label}: the measure-fail names ${LF_JOB} (got ${r.defects[0] && r.defects[0].subject})`) &&
      expect(r.defects[0] && r.defects[0].arm === "cron-obs", `${label}: attributed to cron-obs`);

    scenario("cron-obs ledger fan-out: an UNPARSABLE answer is a measure-fail naming the job, never zero failures");
    if (!okFx.ok) {
      pass = expect(false, okFx.reason) && pass;
    } else {
      // One field where five are expected: exactly the shape a changed query
      // or a psql format flag would produce.
      pass = onlyLfMeasureFail(await runCronObs({ ledgerFanout: "3\n" }), "unparsable") && pass;
    }

    scenario("cron-obs ledger fan-out: a psql that could not run is a measure-fail naming the job, never zero failures");
    if (!okFx.ok) {
      pass = expect(false, okFx.reason) && pass;
    } else {
      const r = await runCronObs({ ledgerFanout: { measureFail: "psql exited 2" } });
      pass =
        onlyLfMeasureFail(r, "psql failure") &&
        // The parser's null path would ALSO yield a measure-fail on the empty
        // stdout, so without this the psql guard could vanish unnoticed: the
        // detail must carry psql's own reason, which only that guard reports.
        expect(
          r.defects[0] && r.defects[0].detail.includes("psql exited 2"),
          `psql failure: the detail carries psql's own reason, not the parser's (got ${r.defects[0] && r.defects[0].detail})`,
        ) &&
        pass;
    }

    scenario("cron-obs ledger fan-out: runs:0 fires cron-ledger-fanout-absent, and exactly the floor (2) is green");
    if (!okFx.ok) {
      pass = expect(false, okFx.reason) && pass;
    } else {
      const zero = await runCronObs({ ledgerFanout: { runs: 0 } });
      const atFloor = await runCronObs({ ledgerFanout: { runs: CRON_OBS_MOD.LEDGER_FANOUT_MIN_RUNS } });
      pass =
        expect(zero.exitCode === 1, `runs:0 exits 1 (got ${zero.exitCode})`) &&
        expect(
          zero.defects.length === 1 && zero.defects[0].kind === "cron-ledger-fanout-absent",
          `runs:0 raises exactly cron-ledger-fanout-absent (got ${zero.defects.map((x) => x.kind).join(", ") || "nothing"})`,
        ) &&
        expect(
          atFloor.exitCode === 0 && atFloor.defects.length === 0,
          `runs at the floor (${CRON_OBS_MOD.LEDGER_FANOUT_MIN_RUNS}) is green (got ${atFloor.defects.map((x) => x.kind).join(", ") || "nothing"}) — the pair proves the floor is a boundary`,
        ) &&
        pass;
    }

    scenario("cron-obs: an EARLIER step's measure-fail does not hide a failing fan-out — BOTH defects are reported");
    if (!okFx.ok) {
      pass = expect(false, okFx.reason) && pass;
    } else {
      const r = await runCronObs({ ttlMeasureFail: "psql exited 2", ledgerFanout: { errored: 1, named: 1 } });
      pass =
        expect(r.exitCode === 1, `exits 1 (got ${r.exitCode})`) &&
        expect(r.defects.length === 2, `exactly two defects (got ${r.defects.length}: ${r.defects.map((x) => x.kind).join(", ")})`) &&
        expect(
          r.defects.some((x) => x.kind === "measure-fail" && x.subject === "pg_net.ttl"),
          "the pg_net.ttl measure-fail is reported",
        ) &&
        expect(
          r.defects.some((x) => x.kind === "cron-ledger-fanout-failed"),
          "AND the fan-out's failed run is reported — step (4) ran after the earlier step gave up",
        ) &&
        expect(
          // ⭐ 2 -> 3 in Phase 246 plan 06: the ops_staleness_check observer read
          // also runs after the earlier step gave up.
          r.tallyByArm["cron-obs"] === 3,
          `the arm issued the TTL read, the fan-out read and the observer read, and skipped only the pg_net join (got ${r.tallyByArm["cron-obs"]})`,
        ) &&
        pass;
    }

    // -----------------------------------------------------------------------
    // Phase 246 plan 06 (ALRT-05). The ops_staleness_check observer step's own
    // boundaries and guards, which the isolation loop (one red fixture per kind)
    // cannot reach. Each is built on ok.json's green match window, so any defect
    // beyond the expected ones is the step misbehaving.
    // -----------------------------------------------------------------------
    const OS_JOB = CRON_OBS_MOD.OPS_STALENESS_JOB;
    const kindsOf = (r) => r.defects.map((x) => x.kind).join(", ") || "nothing";

    scenario("cron-obs ops_staleness_check: exactly the floor (2) observer rows is green and one row fires cron-ops-staleness-absent");
    if (!okFx.ok) {
      pass = expect(false, okFx.reason) && pass;
    } else {
      const atFloor = await runCronObs({ opsStaleness: { runs: CRON_OBS_MOD.OPS_STALENESS_MIN_RUNS } });
      const below = await runCronObs({ opsStaleness: { runs: CRON_OBS_MOD.OPS_STALENESS_MIN_RUNS - 1 } });
      pass =
        expect(
          atFloor.exitCode === 0 && atFloor.defects.length === 0,
          `runs at the floor (${CRON_OBS_MOD.OPS_STALENESS_MIN_RUNS}) is green (got ${kindsOf(atFloor)})`,
        ) &&
        expect(
          below.exitCode === 1 && below.defects.length === 1 && below.defects[0].kind === "cron-ops-staleness-absent",
          `runs one below the floor raises exactly cron-ops-staleness-absent (got ${kindsOf(below)}) — the pair proves the floor is a boundary`,
        ) &&
        pass;
    }

    scenario("cron-obs ops_staleness_check: an unreadable delivery check alone fires cron-ops-staleness-delivery-failed, with its count");
    if (!okFx.ok) {
      pass = expect(false, okFx.reason) && pass;
    } else {
      const r = await runCronObs({ opsStaleness: { deliveryUnreadable: 1 } });
      pass =
        expect(r.exitCode === 1, `exits 1 (got ${r.exitCode})`) &&
        expect(
          r.defects.length === 1 && r.defects[0].kind === "cron-ops-staleness-delivery-failed",
          `deliveryUnreadable:1 raises exactly cron-ops-staleness-delivery-failed (got ${kindsOf(r)})`,
        ) &&
        expect(
          r.defects[0] && r.defects[0].detail.includes("0 ops_staleness_check observer row(s) in the last 11h name a failed delivery and 1 name an unreadable"),
          `the detail carries both counts (got ${r.defects[0] && r.defects[0].detail})`,
        ) &&
        pass;
    }

    scenario("cron-obs ops_staleness_check: no observer rows AND failed deliveries raise BOTH kinds in one run");
    if (!okFx.ok) {
      pass = expect(false, okFx.reason) && pass;
    } else {
      const r = await runCronObs({ opsStaleness: { runs: 0, deliveryFailed: 2 } });
      pass =
        expect(r.exitCode === 1, `exits 1 (got ${r.exitCode})`) &&
        expect(r.defects.length === 2, `exactly two defects (got ${r.defects.length}: ${kindsOf(r)})`) &&
        expect(r.defects.some((x) => x.kind === "cron-ops-staleness-absent"), "the absence is reported") &&
        expect(r.defects.some((x) => x.kind === "cron-ops-staleness-delivery-failed"), "AND the failed delivery is reported") &&
        pass;
    }

    scenario("cron-obs ops_staleness_check: a psql that could not run is ONE measure-fail naming the job, never zero failures");
    if (!okFx.ok) {
      pass = expect(false, okFx.reason) && pass;
    } else {
      const r = await runCronObs({ opsStaleness: { measureFail: "psql exited 2" } });
      pass =
        expect(r.exitCode === 1, `exits 1 (got ${r.exitCode})`) &&
        expect(r.defects.length === 1, `exactly one defect, no other cron-obs kind (got ${r.defects.length}: ${kindsOf(r)})`) &&
        expect(r.defects[0] && r.defects[0].kind === "measure-fail", `the defect is a measure-fail (got ${r.defects[0] && r.defects[0].kind})`) &&
        expect(r.defects[0] && r.defects[0].subject === OS_JOB, `it names ${OS_JOB} (got ${r.defects[0] && r.defects[0].subject})`) &&
        expect(r.defects[0] && r.defects[0].arm === "cron-obs", "attributed to cron-obs") &&
        expect(
          r.defects[0] && r.defects[0].detail.includes("psql exited 2"),
          `the detail carries psql's own reason (got ${r.defects[0] && r.defects[0].detail})`,
        ) &&
        pass;
    }

    scenario("cron-obs ops_staleness_check: a raw answer of two integers or none is a measure-fail, never green");
    if (!okFx.ok) {
      pass = expect(false, okFx.reason) && pass;
    } else {
      for (const [label, raw] of [["two integers", "3\t0\n"], ["an empty answer", ""]]) {
        const r = await runCronObs({ opsStaleness: raw });
        pass =
          expect(r.exitCode === 1, `${label}: exits 1 (got ${r.exitCode})`) &&
          expect(
            r.defects.length === 1 && r.defects[0].kind === "measure-fail" && r.defects[0].subject === OS_JOB,
            `${label}: exactly one measure-fail naming ${OS_JOB} (got ${kindsOf(r)})`,
          ) &&
          pass;
      }
    }

    // Phase 280 review SFH-M1. The dispatch-silent check: DISARMED on a
    // manifest that lists no dispatch job, ARMED on one that lists an active
    // prod_prober_dispatch job, and a boundary pair at the floor.
    // ⭐ CR-01 (round 2): both manifests are FIXTURES. The committed manifest
    // gains the dispatch row at go-live Step 2, so reading it here would turn
    // the self-test red exactly when the founder commits that row.
    scenario("cron-obs dispatch check: disarmed on a manifest with no dispatch job (no query, logged), armed it is green at 1 pg_cron contact and prober-dispatch-silent at 0, and an unreadable manifest or count is a measure-fail");
    if (!okFx.ok) {
      pass = expect(false, okFx.reason) && pass;
    } else {
      const DJOB = CRON_OBS_MOD.DISPATCH_JOB;
      const runDispatch = async ({ manifestPath, dispatchContacts }) => {
        const data = { ...clone(okFx.data), dispatchContacts };
        const inner = fixtureSql({ cronObs: data, ttl: data.ttl, dispatchContacts });
        const seen = [];
        const seams = createSeams({
          sqlRunner: (query, opts) => {
            seen.push(String(query));
            return inner(query, opts);
          },
          clock: () => new Date(data.now),
        });
        const lines = [];
        const r = await runProber({
          arms: [CRON_OBS_MOD.ARM],
          env: { ...SELFTEST_ENV },
          seams,
          armsFloor: 1,
          manifestPath,
          log: (s) => lines.push(s),
        });
        return { r, lines, dispatchQueries: seen.filter((q) => q.includes("->>'trigger'")) };
      };
      const kindsIn = (r) => r.defects.map((x) => x.kind).join(", ") || "nothing";

      // (a) DISARMED: a manifest with no dispatch job. Even a count that would
      // be RED is never read, and the log says so.
      const off = await runDispatch({ manifestPath: SELFTEST_MANIFEST_PATH, dispatchContacts: 0 });
      pass =
        expect(off.r.exitCode === 0 && off.r.defects.length === 0, `disarmed: green, no defect (got exit ${off.r.exitCode}, ${kindsIn(off.r)})`) &&
        expect(off.dispatchQueries.length === 0, `disarmed: the count query is never issued (got ${off.dispatchQueries.length})`) &&
        expect(off.lines.some((l) => l.includes(`${DJOB} check DISARMED`)), "disarmed: the run log says the check is disarmed") &&
        pass;

      // (b) ARMED, boundary pair, on LITERAL counts (WR-01, round 2): the recorded
      // decision is "fires when NO trigger=pg_cron contact exists in the last 3 h",
      // so exactly ONE contact is green (a single missed or cancelled hourly
      // dispatch must not page) and ZERO is RED. The floor is pinned to 1 as
      // well, so moving it cannot pass by moving both sides of a derived pair.
      const at = await runDispatch({ manifestPath: SELFTEST_ARMED_MANIFEST_PATH, dispatchContacts: 1 });
      const none = await runDispatch({ manifestPath: SELFTEST_ARMED_MANIFEST_PATH, dispatchContacts: 0 });
      pass =
        expect(CRON_OBS_MOD.DISPATCH_MIN_CONTACTS === 1, `the floor is exactly 1 pg_cron contact in 3 h (got ${CRON_OBS_MOD.DISPATCH_MIN_CONTACTS})`) &&
        expect(at.r.exitCode === 0 && at.r.defects.length === 0, `armed with exactly one pg_cron contact: green (got ${kindsIn(at.r)})`) &&
        expect(at.dispatchQueries.length === 1, `armed: exactly one count query (got ${at.dispatchQueries.length})`) &&
        expect(at.lines.some((l) => l.includes(`${DJOB} check ARMED`)), "armed: the run log says the check is armed") &&
        expect(
          none.r.exitCode === 1 && none.r.defects.length === 1 && none.r.defects[0].kind === "prober-dispatch-silent",
          `armed, zero pg_cron contacts: exactly prober-dispatch-silent (got ${kindsIn(none.r)})`,
        ) &&
        expect(
          none.r.defects[0] && none.r.defects[0].detail.includes("0 prod_prober contact row(s) with trigger pg_cron") && !none.r.defects[0].detail.includes("{"),
          `the detail names the count and the trigger token only (got ${none.r.defects[0] && none.r.defects[0].detail})`,
        ) &&
        pass;

      // (c) Never zero for lack of evidence: a psql that could not run, an
      // unparsable count and an unreadable manifest are each ONE measure-fail.
      for (const [label, opts] of [
        ["a psql that could not run", { manifestPath: SELFTEST_ARMED_MANIFEST_PATH, dispatchContacts: { measureFail: "psql exited 2" } }],
        ["an unparsable count", { manifestPath: SELFTEST_ARMED_MANIFEST_PATH, dispatchContacts: "not-a-number\n" }],
        ["an unreadable manifest", { manifestPath: join(FIXTURE_ROOT, "cron-obs", "no-such-manifest.json"), dispatchContacts: 3 }],
      ]) {
        const x = await runDispatch(opts);
        pass =
          expect(
            x.r.exitCode === 1 && x.r.defects.length === 1 && x.r.defects[0].kind === "measure-fail" && x.r.defects[0].subject === DJOB,
            `${label}: exactly one measure-fail naming ${DJOB}, never zero contacts and never disarmed (got ${kindsIn(x.r)})`,
          ) && pass;
      }
    }

    // Phase 280 review SFH-M1. The contact row's `metadata.trigger` is one of a
    // closed list and never echoes input.
    scenario("the contact row's metadata.trigger is chosen from a closed list: pg_cron from TRIGGER, schedule or workflow_dispatch from GITHUB_EVENT_NAME, everything else 'other', and no environment text reaches the INSERT");
    {
      const cases = [
        [{ TRIGGER: "pg_cron", GITHUB_EVENT_NAME: "workflow_dispatch" }, "pg_cron"],
        [{ TRIGGER: "", GITHUB_EVENT_NAME: "schedule" }, "schedule"],
        [{ GITHUB_EVENT_NAME: "workflow_dispatch" }, "workflow_dispatch"],
        [{ GITHUB_EVENT_NAME: "push" }, "other"],
        [{}, "other"],
        [{ TRIGGER: "pg_cron'); DROP TABLE x; --", GITHUB_EVENT_NAME: "schedule'; --" }, "other"],
      ];
      for (const [env, want] of cases) {
        const got = contactTrigger(env);
        pass =
          expect(got === want, `contactTrigger(${JSON.stringify(env)}) is ${want} (got ${got})`) &&
          expect(CONTACT_TRIGGER_TOKENS.includes(got), `${got} is one of the closed token list`) &&
          pass;
      }
      const seen = [];
      const spy = createSeams({
        sqlRunner: (query, opts) => {
          seen.push(String(query));
          return fixtureSql({})(query, opts);
        },
      });
      await recordProberContact({
        seams: spy,
        log: () => {},
        addDefect: () => {},
        hadDefects: false,
        env: { TRIGGER: "pg_cron" },
      });
      pass =
        expect(
          seen.length === 1 && seen[0] === contactInsertSql("ok", "pg_cron") && seen[0].includes("'trigger', 'pg_cron'"),
          `a TRIGGER=pg_cron run writes the contact row with trigger pg_cron, byte-identical to the shipped statement (got ${seen[0]})`,
        ) && pass;
    }
  }

  // -------------------------------------------------------------------------
  // Phase 246 plan 03 (ALRT-08). The match engine's 200 body status, judged
  // under the founder's rule (RULE-MATCH). `judgeCronObs` is pure, so each
  // scenario drives it directly with one synthetic 2xx row; the isolation loop
  // above covers one failing and one unreadable body end to end, these cover
  // every status the engine returns, an unknown one and a truncated head.
  // -------------------------------------------------------------------------
  {
    const BODY_NOW = new Date("2026-09-05T12:00:00Z");
    const judgeBody = (head) =>
      CRON_OBS_MOD.judgeCronObs(
        [
          {
            jobCount: 1,
            runid: "901003",
            startTime: "2026-09-05T11:30:00Z",
            id: "70003",
            statusCode: 200,
            timedOut: false,
            errorMsg: "",
            created: "2026-09-05T11:30:04Z",
            contentHead: head,
          },
        ],
        BODY_NOW,
        6 * 60 * 60,
        quiet,
      );
    const bodyOf = (status, extra = "") =>
      `{"status":"${status}","processed":0,"skipped":6,"failed":0${extra},"retention_deleted":0,"duration_s":1.2}`;
    const kindsOf = (defects) => defects.map((d) => d.kind).join(", ") || "nothing";

    scenario("cron-obs body status: ok (processed 0), partial (failed 0), disabled and no_allocators are healthy — zero defects");
    {
      const healthy = [
        ["ok", bodyOf("ok")],
        ["partial with failed 0", '{"status":"partial","processed":3,"skipped":1,"failed":0,"retention_deleted":0,"duration_s":1.2}'],
        // The real `_early_return("disabled", disabled=True)` shape carries the
        // counters (Phase 280 review WR-02: `failed` is read for every healthy
        // status, so a bare `{"status":"disabled"}` is no longer a healthy shape).
        ["disabled", '{"status":"disabled","processed":0,"skipped":0,"failed":0,"retention_deleted":0,"duration_s":0.1,"disabled":true}'],
        ["no_allocators", '{"status":"no_allocators","processed":0,"skipped":0,"failed":0}'],
      ];
      for (const [label, head] of healthy) {
        const d = judgeBody(head);
        pass = expect(d.length === 0, `${label} is healthy (got ${kindsOf(d)})`) && pass;
      }
    }

    scenario("cron-obs body status: total_failure, degraded, kill_switch_unavailable and empty_universe are each exactly one cron-body-failed naming the token and no body");
    {
      for (const status of ["total_failure", "degraded", "kill_switch_unavailable", "empty_universe"]) {
        const d = judgeBody(bodyOf(status));
        pass =
          expect(
            d.length === 1 && d[0].kind === "cron-body-failed",
            `${status} raises exactly one cron-body-failed (got ${kindsOf(d)})`,
          ) &&
          expect(
            d.length === 1 && d[0].detail.includes(status) && !d[0].detail.includes("{"),
            `${status}: the detail names the token and carries no body (got ${d[0] && d[0].detail})`,
          ) &&
          pass;
      }
    }

    scenario("cron-obs body status: skipped, a made-up future status and an empty body are each exactly one cron-body-unreadable");
    {
      const unreadable = [
        ["skipped", bodyOf("skipped")],
        ["a future status", bodyOf("quarantined")],
        ["an empty body", ""],
        ["a non-JSON body", "<html>Bad Gateway</html>"],
        ["a status that is not a token", '{"status":"Total Failure"}'],
      ];
      for (const [label, head] of unreadable) {
        const d = judgeBody(head);
        pass =
          expect(
            d.length === 1 && d[0].kind === "cron-body-unreadable",
            `${label} raises exactly one cron-body-unreadable (got ${kindsOf(d)})`,
          ) &&
          expect(
            d.length === 1 && !d[0].detail.includes("{") && !d[0].detail.includes("<"),
            `${label}: the detail carries no body text (got ${d[0] && d[0].detail})`,
          ) &&
          pass;
      }
    }

    scenario("cron-obs body status: a 200-character head cut mid-value still yields its status — degraded fires, ok stays green");
    {
      const cut = (status, failed) => {
        const prefix = `{"status":"${status}","processed":0,"skipped":0,"failed":${failed},"note":"`;
        return prefix + "x".repeat(200 - prefix.length);
      };
      const bad = cut("degraded", 3);
      const good = cut("ok", 0);
      pass =
        expect(bad.length === 200 && good.length === 200, "PRECONDITION: both heads are exactly 200 characters") &&
        expect(
          (() => {
            try {
              JSON.parse(bad);
              return false;
            } catch {
              return true;
            }
          })(),
          "PRECONDITION: the cut head is NOT valid JSON, so only the regex fallback can read it",
        ) &&
        expect(kindsOf(judgeBody(bad)) === "cron-body-failed", `a cut degraded head raises cron-body-failed (got ${kindsOf(judgeBody(bad))})`) &&
        expect(judgeBody(good).length === 0, `a cut ok head is green (got ${kindsOf(judgeBody(good))})`) &&
        pass;
    }

    // Phase 280 plan 02 (OPSA-05, founder ruling 2026-12-07): any failure pages,
    // `partial` and `ok` alike, and a count the head cannot carry is unreadable.
    scenario("cron-obs body failed count: partial with failed 2, ok, disabled and no_allocators with failed 1 each raise exactly one cron-body-allocator-failed naming only the token and the integer");
    {
      const rows = [
        ["partial", 2, '{"status":"partial","processed":3,"skipped":1,"failed":2,"retention_deleted":0,"duration_s":1.2}'],
        ["ok", 1, '{"status":"ok","processed":3,"skipped":1,"failed":1,"retention_deleted":0,"duration_s":1.2}'],
        // Phase 280 review WR-02: a mid-run kill-switch abort answers `disabled`
        // with the live counters; `no_allocators` is judged the same way.
        ["disabled", 1, '{"status":"disabled","processed":3,"skipped":1,"failed":1,"retention_deleted":0,"duration_s":1.2}'],
        ["no_allocators", 1, '{"status":"no_allocators","processed":0,"skipped":0,"failed":1}'],
      ];
      for (const [status, failed, head] of rows) {
        const d = judgeBody(head);
        pass =
          expect(
            d.length === 1 && d[0].kind === "cron-body-allocator-failed",
            `${status} with failed ${failed} raises exactly one cron-body-allocator-failed (got ${kindsOf(d)})`,
          ) &&
          expect(
            d.length === 1 &&
              d[0].detail.includes(`status is ${status} with failed=${failed}`) &&
              !d[0].detail.includes("{"),
            `${status}: the detail names the token and failed=${failed} and carries no body (got ${d[0] && d[0].detail})`,
          ) &&
          pass;
      }
      // An unreadable count on a healthy status is never green (WR-02): the
      // other endpoint's `{"status":"disabled","disabled":true}` carries no
      // `failed`, so it is cron-body-unreadable here.
      for (const head of ['{"status":"disabled"}', '{"status":"no_allocators"}']) {
        const d = judgeBody(head);
        pass =
          expect(
            d.length === 1 && d[0].kind === "cron-body-unreadable",
            `${head} with no failed count raises exactly one cron-body-unreadable (got ${kindsOf(d)})`,
          ) && pass;
      }
    }

    scenario("cron-obs body failed count: a cut head yields failed only when the key and a terminator survive; otherwise cron-body-unreadable");
    {
      // Pad with whitespace after the status so each head is exactly 200
      // characters and ends at the chosen point; the tail is what the cap cut.
      const headOf = (status, tail) => {
        const lead = `{"status":"${status}",`;
        return lead + " ".repeat(200 - lead.length - tail.length) + tail;
      };
      const cases = [
        ["a partial head carrying failed 3 and a terminator", headOf("partial", '"processed":2,"skipped":3,"failed":3,"retention_dele'), "cron-body-allocator-failed"],
        ["an ok head cut before the failed key", headOf("ok", '"processed":2,"skipped":3,"fai'), "cron-body-unreadable"],
        ["an ok head cut inside the digits of failed", headOf("ok", '"processed":2,"skipped":3,"failed":1'), "cron-body-unreadable"],
      ];
      for (const [label, head, kind] of cases) {
        const d = judgeBody(head);
        pass =
          expect(head.length === 200, `PRECONDITION: ${label} is exactly 200 characters (got ${head.length})`) &&
          expect(
            (() => {
              try {
                JSON.parse(head);
                return false;
              } catch {
                return true;
              }
            })(),
            `PRECONDITION: ${label} is NOT valid JSON, so only the regex fallback can read it`,
          ) &&
          expect(
            d.length === 1 && d[0].kind === kind,
            `${label} raises exactly one ${kind} (got ${kindsOf(d)})`,
          ) &&
          expect(d.length === 1 && !d[0].detail.includes("{"), `${label}: the detail carries no body text (got ${d[0] && d[0].detail})`) &&
          pass;
      }
    }
  }

  // -------------------------------------------------------------------------
  // Phase 280 plan 01 (OPSA-02). No remote text reaches a cron-obs defect line.
  // The defect table `runProber` prints is what `incident.mjs` `parseLog` copies
  // into a PUBLIC issue, so each scenario here reads that printed text, never a
  // return value alone. SCOPE: this proves no response BODY, `error_msg` or 2xx
  // STATUS text reaches a cron-obs defect line. It does NOT prove "no remote text
  // anywhere": a `measure-fail` detail still carries redacted psql stderr
  // (`seams.mjs`), which is a deferred item of this phase, not covered here.
  // The markers are synthetic, alphanumeric and not credential-shaped.
  // -------------------------------------------------------------------------
  {
    const LEAK_OKFX = loadFixture("cron-obs", "ok.json");
    const BODY_MARKER = "ZqLeakMarker280Body";

    scenario("cron-obs remote text: a non-2xx body carrying a marker never reaches the printed defect table, and the line still names the code and the run");
    if (!LEAK_OKFX.ok) {
      pass = expect(false, LEAK_OKFX.reason) && pass;
    } else {
      const data = clone(LEAK_OKFX.data);
      const replaced = data.rows[0];
      // Same run id and response id; the answer is a 500 whose body carries the marker.
      data.rows[0] = [
        replaced[0],
        replaced[1],
        replaced[2],
        "500",
        "f",
        "",
        replaced[6],
        `{"detail":"${BODY_MARKER}","trace":"boom"}`,
      ];
      const lines = [];
      const seams = createSeams({
        sqlRunner: fixtureSql({ cronObs: data, ttl: data.ttl }),
        clock: () => new Date(data.now),
      });
      const r = await runProber({
        arms: [CRON_OBS_MOD.ARM],
        env: { ...SELFTEST_ENV },
        seams,
        armsFloor: 1,
        log: (s) => lines.push(s),
      });
      const printed = lines.join("\n");
      pass =
        expect(
          r.defects.length === 1 && r.defects[0].kind === "cron-non-2xx",
          `the 500 raises exactly one cron-non-2xx (got ${r.defects.map((x) => x.kind).join(", ") || "nothing"})`,
        ) &&
        expect(
          !printed.includes(BODY_MARKER),
          `no printed line carries the body marker ${BODY_MARKER}, which the public issue would copy`,
        ) &&
        expect(
          r.defects.length === 1 && !r.defects[0].detail.includes("{"),
          `the defect detail carries no body text (got ${r.defects[0] && r.defects[0].detail})`,
        ) &&
        // POSITIVE CONTROL: the line still prints what it is allowed to, so this
        // scenario cannot pass by printing nothing.
        expect(
          printed.includes("answered 500") && printed.includes(replaced[0]),
          `POSITIVE CONTROL: the printed table still names "answered 500" and run ${replaced[0]}`,
        ) &&
        pass;
    }
  }

  // -------------------------------------------------------------------------
  // Phase 280 plan 01 (OPSA-02), task 2. The pure judge, over the other two
  // sites that printed remote text (`error_msg`, an unrecognised 2xx status)
  // and the 502 body, plus the closed-set transport tag. `judgeCronObs` is
  // pure, so each row is one synthetic call, in `judgeBody`'s shape.
  // -------------------------------------------------------------------------
  {
    const LEAK_NOW = new Date("2026-09-05T12:00:00Z");
    const MIXED_BODY = "ZqLeakMarker280Body";
    const MIXED_ERR = "ZqLeakMarker280Err";
    const LOWER_STATUS = "zqleakmarkerstatus";
    const leakRow = (over) => ({
      jobCount: 1,
      runid: "901003",
      startTime: "2026-09-05T11:30:00Z",
      id: "70003",
      statusCode: 200,
      timedOut: false,
      errorMsg: "",
      created: "2026-09-05T11:30:04Z",
      contentHead: "",
      ...over,
    });
    const judgeLeakRow = (over) => CRON_OBS_MOD.judgeCronObs([leakRow(over)], LEAK_NOW, 6 * 60 * 60, quiet);
    const kindsOf = (defects) => defects.map((d) => d.kind).join(", ") || "nothing";
    const textOf = (d) => `${d.subject}\n${d.detail}`;
    const carries = (d, token) => textOf(d).toLowerCase().includes(token.toLowerCase());

    scenario("cron-obs remote text: body, error_msg and an unrecognised status carrying markers reach no defect line, and each line still names its run");
    {
      const cases = [
        {
          label: "a 502 with a marker body",
          over: { statusCode: 502, contentHead: `<html>${MIXED_BODY}</html>` },
          kind: "cron-non-2xx",
          markers: [MIXED_BODY],
          names: ["answered 502"],
        },
        {
          label: "a transport error, not timed out, with a marker error_msg inside connection-like text",
          over: { statusCode: null, timedOut: false, errorMsg: `Couldn't connect ${MIXED_ERR} to server` },
          kind: "cron-transport-error",
          markers: [MIXED_ERR],
          names: ["tag="],
        },
        {
          label: "a transport error, timed out, with a marker error_msg",
          over: { statusCode: null, timedOut: true, errorMsg: `${MIXED_ERR} Timeout was reached` },
          kind: "cron-transport-error",
          markers: [MIXED_ERR],
          names: ["tag="],
        },
        {
          label: "a 200 whose body status is a long lowercase marker token",
          over: { statusCode: 200, contentHead: `{"status":"${LOWER_STATUS}"}` },
          kind: "cron-body-unreadable",
          markers: [LOWER_STATUS],
          names: [`(${LOWER_STATUS.length} characters)`],
        },
      ];
      for (const c of cases) {
        const d = judgeLeakRow(c.over);
        pass =
          expect(
            d.length === 1 && d[0].kind === c.kind,
            `${c.label}: exactly one ${c.kind} (got ${kindsOf(d)})`,
          ) &&
          expect(
            d.length === 1 && c.markers.every((m) => !carries(d[0], m)),
            `${c.label}: neither subject nor detail carries the marker (got ${d[0] && textOf(d[0])})`,
          ) &&
          expect(
            d.length === 1 && !d[0].detail.includes("error_msg:"),
            `${c.label}: the detail never prints an error_msg clause (got ${d[0] && d[0].detail})`,
          ) &&
          // POSITIVE CONTROLS: the line still names its run and its allowed facts.
          expect(
            d.length === 1 && d[0].detail.includes("run 901003") && c.names.every((n) => d[0].detail.includes(n)),
            `${c.label}: POSITIVE CONTROL — the detail names run 901003 and ${c.names.join(", ")} (got ${d[0] && d[0].detail})`,
          ) &&
          pass;
      }
    }

    scenario("cron-obs transportErrorTag: a closed, frozen set; timeout first, TLS before connection, default other");
    {
      const tagFn = CRON_OBS_MOD.transportErrorTag;
      pass = expect(typeof tagFn === "function", "transportErrorTag is exported from the cron-obs arm") && pass;
      if (typeof tagFn === "function") {
        const tags = CRON_OBS_MOD.TRANSPORT_ERROR_TAGS;
        const table = [
          [{ timedOut: true, errorMsg: "" }, "timeout"],
          [{ timedOut: false, errorMsg: "Timeout was reached" }, "timeout"],
          [{ timedOut: false, errorMsg: "Operation timed out after 60001 milliseconds" }, "timeout"],
          [{ timedOut: false, errorMsg: "Couldn't resolve host name" }, "dns"],
          [{ timedOut: false, errorMsg: "SSL connect error" }, "tls"],
          [{ timedOut: false, errorMsg: "Couldn't connect to server" }, "connection"],
          [{ timedOut: false, errorMsg: `unexpected ${MIXED_ERR} text` }, "other"],
        ];
        for (const [input, want] of table) {
          const got = tagFn(input);
          pass =
            expect(
              got === want,
              `transportErrorTag(${JSON.stringify(input)}) is ${want} (got ${got})`,
            ) &&
            expect(
              Array.isArray(tags) && tags.includes(got),
              `${JSON.stringify(got)} is a member of TRANSPORT_ERROR_TAGS`,
            ) &&
            pass;
        }
        pass =
          expect(Object.isFrozen(tags), "TRANSPORT_ERROR_TAGS is frozen") &&
          expect(
            JSON.stringify(tags) === JSON.stringify(["timeout", "dns", "tls", "connection", "other"]),
            `TRANSPORT_ERROR_TAGS is the frozen closed set (got ${JSON.stringify(tags)})`,
          ) &&
          pass;
      }
    }
  }

  // -------------------------------------------------------------------------
  // Phase 233 plan 04 (FRESH-02). The freshness arm's silent-green guards, which
  // the isolation loop cannot reach: a measure-fail takes no remedy, and each
  // guard is a DIFFERENT way an empty, truncated, renamed or malformed read
  // could otherwise come back GREEN. Built on ok.json's rows, so any defect
  // beyond the expected one is the arm misbehaving.
  // -------------------------------------------------------------------------
  {
    const frOk = loadFixture("freshness", "ok.json");
    const runFresh = async (overrides, lines = []) => {
      const data = { ...clone(frOk.data), ...overrides };
      const seams = createSeams({ sqlRunner: fixtureSql({ freshness: data }) });
      return runProber({
        arms: [FRESHNESS_MOD.ARM],
        env: { ...SELFTEST_ENV },
        seams,
        armsFloor: 1,
        log: (s) => lines.push(s),
      });
    };
    const onlyFrMeasureFail = (r, label, subject) =>
      expect(r.exitCode === 1, `${label}: exits 1 (got ${r.exitCode})`) &&
      expect(r.defects.length === 1, `${label}: exactly one defect (got ${r.defects.length}: ${r.defects.map((x) => x.kind).join(", ")})`) &&
      expect(r.defects[0] && r.defects[0].kind === "measure-fail", `${label}: the defect is a measure-fail, never a pass and never a stale page (got ${r.defects[0] && r.defects[0].kind})`) &&
      expect(r.defects[0] && r.defects[0].arm === "freshness", `${label}: attributed to freshness`) &&
      expect(r.defects[0] && r.defects[0].subject === subject, `${label}: the subject is "${subject}" (got ${r.defects[0] && r.defects[0].subject})`);
    // Two rows that judge fresh, so a guard that vanishes reads GREEN, not a stale page.
    const twoFresh = () => (frOk.ok ? clone(frOk.data.rows.slice(0, 2)) : []);

    scenario("freshness: an UNPARSABLE per-key row is a measure-fail naming the arm, never a green or a stale page");
    if (!frOk.ok) {
      pass = expect(false, frOk.reason) && pass;
    } else {
      // Two fields where nine are expected: the shape a changed query would produce.
      pass = onlyFrMeasureFail(await runFresh({ rows: "deribit\tcccc0001\n" }), "unparsable row", "freshness keys") && pass;
    }

    scenario("freshness: a per-key read with FEWER rows than the scope counted is a measure-fail (the keys never seen are the point)");
    if (!frOk.ok) {
      pass = expect(false, frOk.reason) && pass;
    } else {
      const r = await runFresh({ scope: { derived: 3, withInputs: 3, withTerminal: 3 }, rows: twoFresh() });
      pass =
        onlyFrMeasureFail(r, "truncated read", "freshness keys") &&
        expect(
          r.defects[0] && r.defects[0].detail.includes("counted 3") && r.defects[0].detail.includes("returned 2"),
          `truncated read: the detail carries both counts (got ${r.defects[0] && r.defects[0].detail})`,
        ) &&
        pass;
    }

    scenario("freshness: derived keys with NONE carrying realized_terminal_day is a measure-fail, even when every row would judge fresh");
    if (!frOk.ok) {
      pass = expect(false, frOk.reason) && pass;
    } else {
      const r = await runFresh({ scope: { derived: 2, withInputs: 2, withTerminal: 0 }, rows: twoFresh() });
      pass =
        onlyFrMeasureFail(r, "no terminal day", "key_inputs") &&
        expect(
          // Scope read + strategy read: the strategy step runs after every key-pass
          // early return (Phase 246 plan 08), but the per-key read is still never issued.
          r.tallyByArm.freshness === 2,
          `no terminal day: the guard returns before the per-key read, so only the scope and strategy reads were issued (got ${r.tallyByArm.freshness} seam call(s))`,
        ) &&
        pass;
    }

    scenario("freshness: a scope psql that could not run is a measure-fail and the per-key read is never issued");
    if (!frOk.ok) {
      pass = expect(false, frOk.reason) && pass;
    } else {
      const r = await runFresh({ scope: { measureFail: "psql exited 2" } });
      pass =
        onlyFrMeasureFail(r, "scope psql failure", "freshness scope") &&
        expect(
          r.defects[0] && r.defects[0].detail.includes("psql exited 2"),
          `scope psql failure: the detail carries psql's own reason (got ${r.defects[0] && r.defects[0].detail})`,
        ) &&
        expect(
          // Scope read + strategy read (Phase 246 plan 08); the per-key read is never issued.
          r.tallyByArm.freshness === 2,
          `scope psql failure: only the scope and strategy reads were issued (got ${r.tallyByArm.freshness} seam call(s))`,
        ) &&
        pass;
    }

    scenario("freshness: a non-ISO day (2026-02-30) is a measure-fail, never rolled into March and never judged");
    if (!frOk.ok) {
      pass = expect(false, frOk.reason) && pass;
    } else {
      const rows = twoFresh().slice(0, 1);
      rows[0].newestFlow = "2026-02-30";
      const r = await runFresh({ scope: { derived: 1, withInputs: 1, withTerminal: 1 }, rows });
      pass =
        onlyFrMeasureFail(r, "non-ISO day", "freshness keys") &&
        expect(
          r.defects[0] && r.defects[0].detail.includes("newest_flow"),
          `non-ISO day: the detail names the column (got ${r.defects[0] && r.defects[0].detail})`,
        ) &&
        pass;
    }

    scenario("freshness: an anchor reason on key X never covers key Y's uncovered gap");
    if (!frOk.ok) {
      pass = expect(false, frOk.reason) && pass;
    } else {
      const base = frOk.data.rows[0];
      const x = { ...clone(base), venue: "deribit", tag: "dddd0002", newestReturn: "2026-10-01", anchorNullReason: "balance_error", newestFlow: "2026-11-23", terminalDay: "2026-11-23", markDay: "", tinyDays: [] };
      const y = { ...clone(base), venue: "binance", tag: "eeee0002", newestReturn: "2026-11-10", anchorNullReason: "", newestFlow: "2026-11-23", terminalDay: "2026-11-23", markDay: "", tinyDays: [] };
      const r = await runFresh({ scope: { derived: 2, withInputs: 2, withTerminal: 2 }, rows: [x, y] });
      pass =
        expect(r.exitCode === 1, `anchor X beside stale Y exits 1 (got ${r.exitCode})`) &&
        expect(
          r.defects.length === 1 && r.defects[0].kind === "freshness-stale",
          `exactly one freshness-stale (got ${r.defects.map((d) => d.kind).join(", ") || "nothing"})`,
        ) &&
        expect(
          r.defects[0] && r.defects[0].subject === "binance#eeee0002",
          `the subject is Y, not X (got ${r.defects[0] && r.defects[0].subject})`,
        ) &&
        pass;
    }

    scenario("freshness: a lone key with a key_inputs row and NO stored return day is not judged and not paged when a fresh key of its venue is judged");
    if (!frOk.ok) {
      pass = expect(false, frOk.reason) && pass;
    } else {
      const base = frOk.data.rows[0];
      const fresh = { ...clone(base), tag: "dddd0003" };
      const idle = { ...clone(base), venue: base.venue, tag: "dddd0004", newestReturn: "", newestFlow: "2026-11-20", terminalDay: "", markDay: "", tinyDays: [] };
      const lines = [];
      const r = await runFresh({ scope: { derived: 2, withInputs: 2, withTerminal: 2 }, rows: [fresh, idle] }, lines);
      pass =
        expect(r.exitCode === 0, `a new or idle key with no stored return beside a fresh key of its venue exits 0 (got ${r.exitCode})`) &&
        expect(r.defects.length === 0, `no defect (got ${r.defects.map((d) => d.kind).join(", ") || "nothing"})`) &&
        expect(
          lines.some((l) => l.includes("no_returns=1")),
          "the key is still counted as no_returns on the summary line",
        ) &&
        pass;
    }

    scenario("freshness: a derived key with NO key_inputs row is a measure-fail naming its venue#tag, never a quiet skip");
    if (!frOk.ok) {
      pass = expect(false, frOk.reason) && pass;
    } else {
      const base = frOk.data.rows[0];
      const fresh = { ...clone(base), tag: "dddd0005" };
      const bare = { venue: "unknown", tag: "dddd0006", newestReturn: "2026-11-10", anchorNullReason: "", newestFlow: "", terminalDay: "", markDay: "", tinyDays: [], hasInputs: false };
      const r = await runFresh({ scope: { derived: 2, withInputs: 1, withTerminal: 1 }, rows: [fresh, bare] });
      pass =
        onlyFrMeasureFail(r, "no key_inputs row", "unknown#dddd0006") &&
        expect(
          r.defects[0] && r.defects[0].detail.includes("no key_inputs row"),
          `no key_inputs row: the detail names the cause (got ${r.defects[0] && r.defects[0].detail})`,
        ) &&
        pass;
    }

    scenario("freshness: a venue whose only keys are not judged is a measure-fail on its own subject while another venue is fresh");
    if (!frOk.ok) {
      pass = expect(false, frOk.reason) && pass;
    } else {
      const base = frOk.data.rows[0];
      const fresh = { ...clone(base), tag: "dddd0007" };
      const blind = { ...clone(base), venue: "binance", tag: "dddd0008", newestReturn: "2026-11-10", newestFlow: "", terminalDay: "", markDay: "", tinyDays: [] };
      const r = await runFresh({ scope: { derived: 2, withInputs: 2, withTerminal: 2 }, rows: [fresh, blind] });
      pass =
        onlyFrMeasureFail(r, "binance has only a no_reference key", "freshness binance") &&
        expect(
          r.defects[0] && r.defects[0].detail.includes("no_reference=1") && r.defects[0].detail.includes("no binance key was judged"),
          `the defect names the venue and its not-judged counts (got ${r.defects[0] && r.defects[0].detail})`,
        ) &&
        pass;
    }

    scenario("freshness: a venue whose only key has no stored return day is a measure-fail on its own subject while another venue is fresh");
    if (!frOk.ok) {
      pass = expect(false, frOk.reason) && pass;
    } else {
      const base = frOk.data.rows[0];
      const fresh = { ...clone(base), venue: "deribit", tag: "dddd0010" };
      const idle = { ...clone(base), venue: "binance", tag: "dddd0011", hasInputs: true, anchorNullReason: "", newestReturn: "", newestFlow: "2026-11-20", terminalDay: "", markDay: "", tinyDays: [] };
      const r = await runFresh({ scope: { derived: 2, withInputs: 2, withTerminal: 2 }, rows: [fresh, idle] });
      pass =
        onlyFrMeasureFail(r, "binance has only a no_returns key", "freshness binance") &&
        expect(
          r.defects[0] && r.defects[0].detail.includes("no_returns=1") && r.defects[0].detail.includes("no binance key was judged"),
          `the defect names the venue and its no_returns count (got ${r.defects[0] && r.defects[0].detail})`,
        ) &&
        pass;
    }

    scenario("freshness: a scope made only of anchor-covered keys is judged by a named reason and exits 0");
    if (!frOk.ok) {
      pass = expect(false, frOk.reason) && pass;
    } else {
      const base = frOk.data.rows[0];
      const anchored = { ...clone(base), venue: "okx", tag: "dddd0009", newestReturn: "2026-10-01", anchorNullReason: "nonpositive", newestFlow: "2026-11-20", terminalDay: "2026-11-23", markDay: "", tinyDays: [] };
      const r = await runFresh({ scope: { derived: 1, withInputs: 1, withTerminal: 1 }, rows: [anchored] });
      pass =
        expect(r.exitCode === 0, `an all-coveredAnchor scope exits 0 (got ${r.exitCode})`) &&
        expect(r.defects.length === 0, `no defect (got ${r.defects.map((d) => d.kind).join(", ") || "nothing"})`) &&
        pass;
    }

    scenario("freshness: the scope log line is printed exactly once and carries the scope's own three counts (plan 233-06 reads it)");
    if (!frOk.ok) {
      pass = expect(false, frOk.reason) && pass;
    } else {
      const lines = [];
      const r = await runFresh({}, lines);
      const scopeLines = lines.filter((l) => l.startsWith("freshness: scope "));
      const m = /^freshness: scope derived=([0-9]+) with_inputs=([0-9]+) with_terminal=([0-9]+)$/.exec(scopeLines[0] || "");
      const sc = frOk.data.scope;
      pass =
        expect(r.exitCode === 0, `the GREEN control exits 0 (got ${r.exitCode})`) &&
        expect(scopeLines.length === 1, `exactly one scope line (got ${scopeLines.length})`) &&
        expect(m !== null, `the scope line has the pinned shape (got ${scopeLines[0]})`) &&
        expect(
          m !== null &&
            Number(m[1]) === sc.derived &&
            Number(m[2]) === sc.withInputs &&
            Number(m[3]) === sc.withTerminal,
          `the three numbers equal ok.json's scope ${sc.derived}/${sc.withInputs}/${sc.withTerminal} (got ${scopeLines[0]})`,
        ) &&
        pass;
    }

    // -----------------------------------------------------------------------
    // Phase 246 plan 08 (RULE-STRAT, STRAT-ARM). The strategy-mode step: the
    // boundary, nothing paging twice, the counted-not-paged legs, the empty and
    // unjudged guards, and the step still running after a key-pass early return.
    // Every strategy is built on ok.json's fresh key rows, so any defect beyond
    // the expected one is the arm misbehaving. Tags and days are synthetic.
    // -----------------------------------------------------------------------
    const st = (tag, keyTag, keyNewest, strategyNewest) => ({ tag, keyTag, keyNewest, strategyNewest });
    const staleSubjects = (r) => r.defects.filter((d) => d.kind === "freshness-stale").map((d) => d.subject);

    scenario("freshness strategies: a trail of exactly the bound is fresh and bound plus one pages strategy#<tag> (the boundary pair)");
    if (!frOk.ok) {
      pass = expect(false, frOk.reason) && pass;
    } else {
      const r = await runFresh({
        strategies: [
          st("a1a1a001", "bbbb0001", "2026-11-23", "2026-11-21"),
          st("a1a1a002", "bbbb0001", "2026-11-23", "2026-11-20"),
        ],
      });
      pass =
        expect(r.exitCode === 1, `the boundary pair exits 1 (got ${r.exitCode})`) &&
        expect(r.defects.length === 1, `exactly one defect (got ${r.defects.map((d) => d.kind).join(", ") || "nothing"})`) &&
        expect(
          JSON.stringify(staleSubjects(r)) === JSON.stringify(["strategy#a1a1a002"]),
          `gap 2 stays fresh and gap 3 pages strategy#a1a1a002 (got ${staleSubjects(r).join(", ") || "nothing"})`,
        ) &&
        expect(
          r.defects[0] && r.defects[0].detail.includes("gap 3") && !/[0-9a-f]{32}/.test(r.defects[0].detail),
          `the detail carries the gap and no id (got ${r.defects[0] && r.defects[0].detail})`,
        ) &&
        pass;
    }

    scenario("freshness strategies: a stale key AND its trailing strategy page exactly once, the key's, and the run counts suppressed_by_key=1");
    if (!frOk.ok) {
      pass = expect(false, frOk.reason) && pass;
    } else {
      const staleKey = { ...clone(frOk.data.rows[0]), venue: "binance", tag: "eeee0001", newestReturn: "2026-11-20", anchorNullReason: "", newestFlow: "2026-11-23", terminalDay: "2026-11-23", markDay: "", tinyDays: [] };
      const lines = [];
      const r = await runFresh(
        { scope: { derived: 1, withInputs: 1, withTerminal: 1 }, rows: [staleKey], strategies: [st("a1a1a003", "eeee0001", "2026-11-20", "2026-11-10")] },
        lines,
      );
      pass =
        expect(r.defects.length === 1, `exactly one defect (got ${r.defects.map((d) => `${d.kind} ${d.subject}`).join(", ") || "nothing"})`) &&
        expect(
          JSON.stringify(staleSubjects(r)) === JSON.stringify(["binance#eeee0001"]),
          `the one freshness-stale is the key's, not strategy#a1a1a003 (got ${staleSubjects(r).join(", ") || "nothing"})`,
        ) &&
        expect(
          lines.some((l) => l.startsWith("freshness: strategies ") && l.includes("suppressed_by_key=1")),
          "the strategy log line counts suppressed_by_key=1",
        ) &&
        pass;
    }

    scenario("freshness strategies: a key that is merely covered by stated days does not suppress its trailing strategy");
    if (!frOk.ok) {
      pass = expect(false, frOk.reason) && pass;
    } else {
      const covered = clone(frOk.data.rows.find((x) => x.tag === "aaaa0007"));
      const r = await runFresh({
        scope: { derived: 1, withInputs: 1, withTerminal: 1 },
        rows: [covered],
        strategies: [st("a1a1a004", "aaaa0007", "2026-11-10", "2026-11-01")],
      });
      pass =
        expect(r.defects.length === 1, `exactly one defect (got ${r.defects.map((d) => `${d.kind} ${d.subject}`).join(", ") || "nothing"})`) &&
        expect(
          JSON.stringify(staleSubjects(r)) === JSON.stringify(["strategy#a1a1a004"]),
          `the covered key stays quiet and its strategy pages strategy#a1a1a004 (got ${staleSubjects(r).join(", ") || "nothing"})`,
        ) &&
        pass;
    }

    scenario("freshness strategies: a strategy with no strategy-mode series and one whose key has no key-mode series are counted, not paged");
    if (!frOk.ok) {
      pass = expect(false, frOk.reason) && pass;
    } else {
      const lines = [];
      const r = await runFresh(
        {
          strategies: [
            st("a1a1a005", "bbbb0002", "2026-11-23", ""),
            st("a1a1a006", "bbbb0003", "", "2026-11-23"),
            st("a1a1a007", "bbbb0004", "2026-11-23", "2026-11-23"),
          ],
        },
        lines,
      );
      pass =
        expect(r.exitCode === 0, `the run exits 0 (got ${r.exitCode})`) &&
        expect(r.defects.length === 0, `no defect (got ${r.defects.map((d) => `${d.kind} ${d.subject}`).join(", ") || "nothing"})`) &&
        expect(
          lines.some((l) => l.startsWith("freshness: strategies ") && l.includes("no_strategy_series=1") && l.includes("no_key_series=1") && l.includes("judged=1")),
          "the strategy log line counts no_strategy_series=1 no_key_series=1 judged=1",
        ) &&
        pass;
    }

    scenario("freshness strategies: every in-scope strategy unjudged is exactly one measure-fail on freshness strategies");
    if (!frOk.ok) {
      pass = expect(false, frOk.reason) && pass;
    } else {
      const r = await runFresh({
        strategies: [st("a1a1a008", "bbbb0005", "2026-11-23", ""), st("a1a1a009", "bbbb0006", "", "2026-11-23")],
      });
      pass = onlyFrMeasureFail(r, "all strategies unjudged", "freshness strategies") && pass;
    }

    scenario("freshness strategies: zero strategy rows is a measure-fail on freshness strategies, never green");
    if (!frOk.ok) {
      pass = expect(false, frOk.reason) && pass;
    } else {
      const r = await runFresh({ strategies: [] });
      pass = onlyFrMeasureFail(r, "zero strategy rows", "freshness strategies") && pass;
    }

    scenario("freshness strategies: a scope count larger than the rows is a measure-fail on freshness strategies and the rows are still judged");
    if (!frOk.ok) {
      pass = expect(false, frOk.reason) && pass;
    } else {
      const lines = [];
      const r = await runFresh({ strategies: [st("a1a1a00a", "bbbb0007", "2026-11-23", "2026-11-23")], strategiesScope: 3 }, lines);
      pass =
        onlyFrMeasureFail(r, "strategy scope mismatch", "freshness strategies") &&
        expect(
          r.defects[0] && r.defects[0].detail.includes("counted 3") && r.defects[0].detail.includes("returned 1"),
          `the detail carries both counts (got ${r.defects[0] && r.defects[0].detail})`,
        ) &&
        expect(
          lines.some((l) => l.startsWith("freshness: strategies ") && l.includes("judged=1")),
          "the returned row was still judged",
        ) &&
        pass;
    }

    scenario("freshness strategies: the key-mode scope read failing still runs the strategy step, so a trailing strategy pages beside the scope measure-fail");
    if (!frOk.ok) {
      pass = expect(false, frOk.reason) && pass;
    } else {
      const r = await runFresh({
        scope: { measureFail: "psql exited 2" },
        strategies: [st("a1a1a00b", "bbbb0008", "2026-11-23", "2026-11-19")],
      });
      pass =
        expect(r.exitCode === 1, `exits 1 (got ${r.exitCode})`) &&
        expect(r.defects.length === 2, `exactly two defects (got ${r.defects.map((d) => `${d.kind} ${d.subject}`).join(", ") || "nothing"})`) &&
        expect(
          r.defects.some((d) => d.kind === "measure-fail" && d.subject === "freshness scope"),
          "the scope measure-fail is raised",
        ) &&
        expect(
          JSON.stringify(staleSubjects(r)) === JSON.stringify(["strategy#a1a1a00b"]),
          `the strategy step ran after the early return and paged strategy#a1a1a00b (got ${staleSubjects(r).join(", ") || "nothing"})`,
        ) &&
        pass;
    }
  }

  // -------------------------------------------------------------------------
  scenario("credential-absent fires PER NAME across EVERY arm, blocks only its own arm(s), never a skip (D-06)");
  // -------------------------------------------------------------------------
  {
    // ⚠️ A LOOP EXTENSION, not new counted headers: one scenario that ranges
    // over every registered arm's every required NAME. It runs the WHOLE
    // registry each time, so it asserts both halves of D-06 — the arm that
    // needs the missing name is blocked and produces no verdict, AND every
    // other arm still ran and still measured. A credential gate that quietly
    // blocked the whole run would pass the first half and fail here.
    const allNames = [...new Set(ARMS.flatMap((a) => a.requiredEnv))].sort();
    for (const name of allNames) {
      const built = allGreenSeams();
      if (!built.ok) {
        pass = expect(false, built.reason) && pass;
        break;
      }
      const env = { ...SELFTEST_ENV };
      delete env[name];
      const usingName = ARMS.filter((a) => a.requiredEnv.includes(name));
      const lines = [];
      const r = await runProber({
        arms: ARMS,
        env,
        seams: built.seams,
        armsFloor: 1,
        manifestPath: SELFTEST_MANIFEST_PATH,
        log: (s) => lines.push(s),
      });
      const creds = r.defects.filter((x) => x.kind === "credential-absent");
      const blockedNames = usingName.map((a) => a.name);
      pass =
        expect(r.exitCode === 1, `an absent ${name} exits 1, never 0 (got ${r.exitCode})`) &&
        expect(
          creds.length === usingName.length,
          `an absent ${name} raises one credential-absent defect per arm that needs it (${usingName.length} expected, got ${creds.length})`,
        ) &&
        expect(
          creds.every((c) => c.subject === name),
          `every credential-absent defect names ${name} as its subject`,
        ) &&
        expect(
          creds.every((c) => String(c.detail).includes(name)),
          `every detail names ${name}`,
        ) &&
        expect(lines.includes(`credential: ${name} ABSENT`), `the log carries "credential: ${name} ABSENT"`) &&
        expect(
          r.armsBlocked === usingName.length,
          `exactly the ${usingName.length} arm(s) needing ${name} are BLOCKED [${blockedNames.join(", ")}] (armsBlocked ${r.armsBlocked})`,
        ) &&
        expect(
          r.armsExecuted === ARMS.length - usingName.length,
          `the OTHER ${ARMS.length - usingName.length} arm(s) still executed — one absent name does not silence the whole run (armsExecuted ${r.armsExecuted})`,
        ) &&
        expect(
          blockedNames.every((n) => (r.tallyByArm[n] || 0) === 0),
          `a blocked arm performs no I/O of its own (per-arm tally ${JSON.stringify(r.tallyByArm)})`,
        ) &&
        expect(
          r.seamInvocations >= ARMS.length - usingName.length,
          `and the arms that did run actually measured (seam-invocations ${r.seamInvocations})`,
        ) &&
        expect(
          noDefectOfKind(r.defects, VERDICT_KINDS),
          `no arm reported a verdict about production on this run (absent ${name}) — a blocked arm must be incapable of one, and the green fixtures give the others nothing to report`,
        ) &&
        pass;
    }
  }

  // -------------------------------------------------------------------------
  scenario("the ARMS_FLOOR mechanism fires at the SHIPPING default (D-08)");
  // -------------------------------------------------------------------------
  {
    if (!green.ok) {
      pass = expect(false, green.reason) && pass;
    } else {
      const seams = createSeams({ fetchImpl: fixtureFetch(green.data, SELFTEST_ENV) });
      // ⚠️ The ONE scenario that deliberately inherits the default armsFloor —
      // it is the mechanism under test here.
      const r = await runProber({
        arms: [PYAPI06_ARM],
        env: { ...SELFTEST_ENV },
        seams,
        log: quiet,
      });
      const floors = r.defects.filter((x) => x.kind === "floor");
      pass =
        expect(r.exitCode === 1, `a corpus below ARMS_FLOOR exits 1 (got ${r.exitCode})`) &&
        expect(floors.length === 1, `exactly one floor defect (got ${floors.length})`) &&
        expect(
          String((floors[0] || {}).detail).includes(`1 registered arm(s) < floor ${ARMS_FLOOR}`),
          `the floor defect names the counts: "1 registered arm(s) < floor ${ARMS_FLOOR}"`,
        ) &&
        pass;
    }
  }

  // -------------------------------------------------------------------------
  scenario("absurdity fires when the verdict loop and the seam tally disagree");
  // -------------------------------------------------------------------------
  {
    if (!green.ok) {
      pass = expect(false, green.reason) && pass;
    } else {
      const inner = fixtureFetch(green.data, SELFTEST_ENV);
      const seams = createSeams({ fetchImpl: inner });
      // A seam wrapper that answers correctly but NEVER increments the tally —
      // the stubbed-run shape, reached from inside the process.
      seams.fetch = async (_arm, url, init) => inner(url, init);
      const r = await runProber({
        arms: [PYAPI06_ARM],
        env: { ...SELFTEST_ENV },
        seams,
        armsFloor: 1,
        log: quiet,
      });
      const absurd = r.defects.filter((x) => x.kind === "absurdity");
      pass =
        expect(r.exitCode === 1, `a severed tally exits 1 even though every fixture answer was GREEN (got ${r.exitCode})`) &&
        expect(absurd.length >= 1, `at least one absurdity defect (got ${absurd.length})`) &&
        expect(
          absurd.every((x) => String(x.detail).includes("MEASURE_FAIL")),
          "every absurdity detail is marked MEASURE_FAIL — the GATE failing, not production",
        ) &&
        expect(r.armsExecuted === 1, `the verdict loop still claimed 1 executed arm (got ${r.armsExecuted})`) &&
        expect(r.seamInvocations === 0, `against a ZERO seam tally (got ${r.seamInvocations})`) &&
        pass;
    }
  }

  // -------------------------------------------------------------------------
  scenario("measure-fail is DISTINCT from a verdict — a dead transport is not a green key");
  // -------------------------------------------------------------------------
  {
    if (!green.ok) {
      pass = expect(false, green.reason) && pass;
    } else {
      const data = clone(green.data);
      data.keyed = { status: null, json: null, measureFail: "ECONNREFUSED" };
      const seams = createSeams({ fetchImpl: fixtureFetch(data, SELFTEST_ENV) });
      const r = await runProber({
        arms: [PYAPI06_ARM],
        env: { ...SELFTEST_ENV },
        seams,
        armsFloor: 1,
        log: quiet,
      });
      const mf = r.defects.filter((x) => x.kind === "measure-fail");
      pass =
        expect(r.exitCode === 1, `an unreachable transport exits 1 (got ${r.exitCode})`) &&
        expect(mf.length === 1, `exactly one measure-fail defect (got ${mf.length})`) &&
        expect((mf[0] || {}).arm === "pyapi06", `the measure-fail is attributed to pyapi06 (got ${(mf[0] || {}).arm})`) &&
        expect(
          noDefectOfKind(r.defects, PYAPI06_KINDS),
          "a request that never completed produces NO pyapi06 verdict — could-not-measure is not measured-a-problem, and it is not measured-no-problem either",
        ) &&
        pass;
    }
  }

  // -------------------------------------------------------------------------
  scenario("cron-obs BOUNDARY: a 60s-old run with no response yet is GREEN (recent-run-pending.json)");
  // -------------------------------------------------------------------------
  {
    // The other half of the 120 s in-flight rule. `no-response.json` (121 s
    // old, RED, in the table above) and this fixture (60 s old, GREEN) are a
    // PAIR: together they prove 120 s is a boundary rather than a blanket
    // excuse. Either one alone would be satisfied by an arm that always fires
    // or an arm that never does.
    const fx = loadFixture("cron-obs", "recent-run-pending.json");
    if (!fx.ok) {
      pass = expect(false, fx.reason) && pass;
    } else {
      const lines = [];
      const seams = createSeams({
        sqlRunner: fixtureSql({ cronObs: fx.data, ttl: fx.data.ttl }),
        clock: () => new Date(fx.data.now),
      });
      const r = await runProber({
        arms: [CRON_OBS_MOD.ARM],
        env: { ...SELFTEST_ENV },
        seams,
        armsFloor: 1,
        log: (s) => lines.push(s),
      });
      pass =
        expect(r.exitCode === 0, `a run inside the 120s in-flight grace exits 0 (got ${r.exitCode}; defects ${JSON.stringify(r.defects)})`) &&
        expect(
          noDefectOfKind(r.defects, ["cron-no-observation", "cron-non-2xx", "cron-transport-error"]),
          "an in-flight run raises NO cron verdict — its missing response is not evidence yet",
        ) &&
        expect(
          lines.some((l) => l.includes("excluded — younger than the 120s in-flight grace")),
          "and the run SAYS it excluded it, rather than silently dropping a row",
        ) &&
        pass;
    }
  }

  // -------------------------------------------------------------------------
  scenario("a psql failure is a measure-fail on the SQL arm, never a cron verdict");
  // -------------------------------------------------------------------------
  {
    // The CRON-OBS-01 anti-vacuity risk named in RESEARCH Finding 7: "the query
    // must error (not return 0) if the table is unreadable — check psql's exit
    // status, never parse an empty stdout as zero". A `permission denied` and a
    // healthy hour of 200s must not share a code path.
    const seams = createSeams({
      sqlRunner: () => ({
        status: 1,
        stdout: "",
        stderr: "permission denied for schema net",
        timedOut: false,
        measureFail: "psql exited 1: permission denied for schema net",
      }),
      clock: () => new Date("2026-09-05T12:00:00Z"),
    });
    const r = await runProber({
      arms: [CRON_OBS_MOD.ARM],
      env: { ...SELFTEST_ENV },
      seams,
      armsFloor: 1,
      // CR-01 (round 2): a fixture manifest with no dispatch job, never the committed one.
      manifestPath: SELFTEST_MANIFEST_PATH,
      log: quiet,
    });
    const mf = r.defects.filter((x) => x.kind === "measure-fail");
    pass =
      expect(r.exitCode === 1, `a failing psql exits 1, never 0 (got ${r.exitCode})`) &&
      // ⭐ TWO since Phase 164.6 round 2 (review N4): the ledger fan-out step
      // runs even after the pg_net steps gave up, so a psql that fails for
      // every query yields one measure-fail per INDEPENDENT step, each naming
      // what it could not read. ⭐ THREE since Phase 246 plan 06: the
      // ops_staleness_check observer step is the third independent step.
      expect(mf.length === 3, `exactly three measure-fail defects, one per independent step (got ${mf.length}: ${r.defects.map((x) => x.kind).join(", ")})`) &&
      expect(mf.every((x) => x.arm === "cron-obs"), `all attributed to cron-obs (got ${mf.map((x) => x.arm).join(", ")})`) &&
      expect(
        JSON.stringify(mf.map((x) => x.subject).sort()) === JSON.stringify(["ledger_refresh_fanout", "ops_staleness_check", "pg_net.ttl"]),
        `one names pg_net.ttl, one names ledger_refresh_fanout and one names ops_staleness_check (got ${mf.map((x) => x.subject).join(", ")})`,
      ) &&
      expect(
        noDefectOfKind(r.defects, [
          "cron-no-observation",
          "cron-non-2xx",
          "cron-transport-error",
          "cron-ledger-fanout-failed",
          "cron-ledger-fanout-stuck",
          "cron-ledger-fanout-absent",
          "cron-ledger-fanout-candidate-failed",
          "cron-ops-staleness-absent",
          "cron-ops-staleness-delivery-failed",
        ]),
        "and NO cron verdict of any kind — an empty stdout from a failed psql is not zero problems",
      ) &&
      pass;
  }

  // -------------------------------------------------------------------------
  scenario("the scan window SHRINKS to pg_net.ttl, so a PRUNED response is not reported as missing");
  // -------------------------------------------------------------------------
  {
    const g = loadFixture("cron-obs", "ok.json");
    if (!g.ok) {
      pass = expect(false, g.reason) && pass;
    } else {
      // ok.json's runs are at 11:30 / 10:30 / 09:30 against now = 12:00. Add a
      // run at 09:45 whose response row is GONE. With the default 6h TTL the
      // 3h window covers it and it would be a defect; with a 2h TTL pg_net has
      // PRUNED that response, so its absence says nothing about production and
      // the window must shrink rather than blame it.
      const data = clone(g.data);
      data.rows.push(["901000", "2026-09-05T09:45:00Z", "", "", "", "", "", ""]);
      data.ttl = "2 hours";
      const lines = [];
      const seams = createSeams({
        sqlRunner: fixtureSql({ cronObs: data, ttl: data.ttl }),
        clock: () => new Date(data.now),
      });
      const r = await runProber({
        arms: [CRON_OBS_MOD.ARM],
        env: { ...SELFTEST_ENV },
        seams,
        armsFloor: 1,
        log: (s) => lines.push(s),
      });

      // The control: the SAME fixture with the default TTL must be RED, or the
      // green above would be proving nothing.
      const wide = clone(data);
      wide.ttl = "6 hours";
      const seamsWide = createSeams({
        sqlRunner: fixtureSql({ cronObs: wide, ttl: wide.ttl }),
        clock: () => new Date(wide.now),
      });
      const rWide = await runProber({
        arms: [CRON_OBS_MOD.ARM],
        env: { ...SELFTEST_ENV },
        seams: seamsWide,
        armsFloor: 1,
        log: quiet,
      });

      pass =
        expect(r.exitCode === 0, `with pg_net.ttl = 2 hours the pruned run is out of window and the run exits 0 (got ${r.exitCode}; defects ${JSON.stringify(r.defects)})`) &&
        expect(
          lines.some((l) => l.includes("cron-obs: window shrunk to 2h because pg_net.ttl is shorter than 3h")),
          "the SHRINK is printed — a window that silently moved would be an unexplained change in what the alert means",
        ) &&
        expect(
          lines.some((l) => l.startsWith("cron-obs: pg_net.ttl = 2 hours (7200 s)")),
          "and the TTL itself is printed every run",
        ) &&
        expect(
          rWide.defects.filter((x) => x.kind === "cron-no-observation").length === 1,
          `CONTROL: the SAME fixture with the default 6h TTL is RED (got ${rWide.defects.map((x) => x.kind).join(", ") || "no defects"}) — without this the green above could be an arm that never fires`,
        ) &&
        pass;
    }
  }

  // -------------------------------------------------------------------------
  scenario("every exported *_SQL constant of every arm is a single read-only SELECT (T-164.1-13)");
  // -------------------------------------------------------------------------
  {
    // ⛔ The mechanical form of the standing rule. A write token, the `headers`
    // column, or `job_run_details.status` reaching ANY arm's query text fails
    // here rather than in production.
    const WRITE_TOKENS = /\b(INSERT|UPDATE|DELETE|ALTER|CREATE|DROP|TRUNCATE|GRANT|REVOKE|COPY)\b/i;
    const problems = [];
    let constantCount = 0;
    for (const { name, module } of SQL_ARM_MODULES) {
      const constants = Object.entries(module).filter(([k, v]) => k.endsWith("_SQL") && typeof v === "string");
      if (constants.length < 2) {
        problems.push(`${name} exports ${constants.length} *_SQL constant(s); every SQL arm must export at least 2`);
      }
      for (const [key, sql] of constants) {
        constantCount += 1;
        if (!/^\s*(SELECT|WITH)\b/i.test(sql)) problems.push(`${name}.${key} does not begin with SELECT or WITH`);
        if (WRITE_TOKENS.test(sql)) problems.push(`${name}.${key} carries a WRITE token`);
        if (/\bheaders\b/.test(sql)) problems.push(`${name}.${key} selects the headers column — response headers carry the very key this project already leaked once`);
        if (/job_run_details\.status\b/.test(sql)) problems.push(`${name}.${key} reads job_run_details.status, which records ENQUEUEING and is not evidence of anything`);
        if (sql.includes(";")) problems.push(`${name}.${key} contains a statement separator — every constant must be exactly ONE statement`);
      }
    }
    pass =
      expect(SQL_ARM_MODULES.length >= 1, `at least one SQL arm is registered (got ${SQL_ARM_MODULES.length})`) &&
      expect(constantCount >= SQL_ARM_MODULES.length * 2, `every SQL arm contributed its constants (${constantCount} across ${SQL_ARM_MODULES.length} arm(s))`) &&
      expect(problems.length === 0, `every *_SQL constant is one read-only statement (${problems.join("; ") || "no problems"})`) &&
      pass;
  }

  // -------------------------------------------------------------------------
  // The cron-drift scenarios the ARM_FIXTURE_TABLE cannot express: they need a
  // DIFFERENT manifest, an absent manifest, or no verdict loop at all.
  // -------------------------------------------------------------------------
  //
  // ⚠️ `marker` is the FOURTH argument and defaults to `undefined`, which
  // `fixtureSql` answers with `FIXTURE_DB_MARKER` — the same marker every
  // committed cron-drift manifest fixture records. Passing a DIFFERENT string
  // is how the "this reading came from another database" state is driven, with
  // no new seam and no production-code hook that exists only for the test.
  const driftRun = async (prodRows, manifestPath, log, marker, functionsDir) => {
    const seams = createSeams({ sqlRunner: fixtureSql({ cronJobRows: prodRows, marker }) });
    return runProber({
      arms: [CRON_DRIFT_MOD.ARM],
      env: { ...SELFTEST_ENV },
      seams,
      armsFloor: 1,
      manifestPath,
      functionsDir,
      log,
    });
  };
  const driftFixturePath = (name) => join(FIXTURE_ROOT, "cron-drift", name);

  // -------------------------------------------------------------------------
  scenario("cron-secret-in-command fires on an inline key whose sha MATCHES the manifest");
  // -------------------------------------------------------------------------
  {
    // ⛔ THE POINT OF THE WHOLE ORACLE DESIGN. The manifest and PROD agree byte
    // for byte here — sha equality is ASSERTED below, so this scenario cannot
    // be satisfied by a difference — and it is STILL a defect, because the
    // configuration they agree on is not achievable. An oracle that only asked
    // "does PROD match what we captured?" would have blessed the inline key
    // that sat in jobid 1 for months.
    const prod = loadFixture("cron-drift", "prod-inline-key.json");
    const man = loadFixture("cron-drift", "manifest-inline-key.json");
    if (!prod.ok || !man.ok) {
      pass = expect(false, prod.ok ? man.reason : prod.reason) && pass;
    } else {
      const prodRow = prod.data.find((r) => r.jobname === "match_engine_cron");
      const manRow = man.data.jobs.find((j) => j.jobname === "match_engine_cron");
      const prodSha = CRON_DRIFT_MOD.sha256Hex(CRON_DRIFT_MOD.normalizeCommand(prodRow.command));
      const r = await driftRun(prod.data, driftFixturePath("manifest-inline-key.json"), quiet);
      const secrets = r.defects.filter((x) => x.kind === "cron-secret-in-command");
      pass =
        expect(
          prodSha === manRow.command_sha256,
          `PRECONDITION: the two sides' shas are EQUAL (${prodSha.slice(0, 12)} vs ${String(manRow.command_sha256).slice(0, 12)}) — without this the assertion below could be satisfied by mere inequality`,
        ) &&
        expect(r.exitCode === 1, `an inline key exits 1 even with matching shas (got ${r.exitCode})`) &&
        expect(
          secrets.length === 2,
          `BOTH sides are flagged — the PROD row and the committed manifest row (got ${secrets.length}: ${secrets.map((x) => x.subject).join(", ")})`,
        ) &&
        expect(
          secrets.some((x) => x.subject === "prod:match_engine_cron"),
          "the PROD side is named",
        ) &&
        expect(
          secrets.some((x) => x.subject === "manifest:match_engine_cron"),
          "and so is the committed manifest — a manifest captured from a dirty state is itself a finding",
        ) &&
        expect(
          secrets.every((x) => String(x.detail).includes("[x-service-key-literal]")),
          "the rule id is named in the detail",
        ) &&
        expect(
          secrets.every((x) => String(x.detail).includes("FAKE-inline-key") === false),
          "and the OFFENDING TEXT is never quoted — a hygiene report that printed what it found would be the leak it exists to prevent",
        ) &&
        expect(
          noDefectOfKind(r.defects, ["cron-drift"]),
          "and NO cron-drift is reported, because the two sides genuinely agree",
        ) &&
        pass;
    }
  }

  // -------------------------------------------------------------------------
  scenario("an UNPARSEABLE header region is a measure-fail on the PROD row, never a credential verdict");
  // -------------------------------------------------------------------------
  {
    // ⛔ WHY THIS IS NOT `cron-secret-in-command`. That kind's remedy tells an
    // operator to treat the named secret as EXPOSED and rotate it. For a
    // command whose header argument list does not close, NOTHING WAS FOUND —
    // something could not be READ. Filing a parse failure under a rotation
    // remedy sends someone to rotate a key on no evidence, and teaches them the
    // arm's rotation calls are sometimes noise. It is still a violation (a
    // capture of this row is still refused); it is reported as what it is.
    //
    // ⚠️ THE SUBSTITUTION TARGET IS `audit_log_cold_purge`, NOT
    // `match_engine_cron`, and that is deliberate. `vault-absent` is scoped BY
    // JOBNAME to `match_engine_cron`, so replacing THAT row's command with an
    // unbalanced one fires two rules at once and the scenario could no longer
    // attribute the classification to anything. Picking a job with no
    // jobname-specific rule also keeps this scenario standing when the
    // `vault-absent` redesign lands.
    const prod = loadFixture("cron-drift", "prod-ok.json");
    const red = loadFixture("cron-drift", "hygiene-red.json");
    if (!prod.ok || !red.ok) {
      pass = expect(false, prod.ok ? red.reason : prod.reason) && pass;
    } else {
      const unbalanced = red.data.find((r) => r.rule === "header-unparseable");
      const rows = clone(prod.data);
      const target = rows.find((r) => r.jobname === "audit_log_cold_purge");
      if (target && unbalanced) target.command = unbalanced.command;
      const r = await driftRun(rows, driftFixturePath("manifest.json"), quiet);
      const mf = r.defects.filter((x) => x.kind === "measure-fail" && x.subject === "prod:audit_log_cold_purge");
      pass =
        expect(
          unbalanced !== undefined && target !== undefined,
          "PRECONDITION: hygiene-red.json carries a header-unparseable row and prod-ok.json carries audit_log_cold_purge",
        ) &&
        expect(
          unbalanced !== undefined &&
            CRON_DRIFT_MOD.hygieneViolations("audit_log_cold_purge", unbalanced.command).length === 1,
          "PRECONDITION: that command trips exactly ONE rule under this jobname, so the classification below is attributable",
        ) &&
        expect(
          mf.length === 1,
          `exactly one measure-fail on the PROD row (got ${mf.length}: ${r.defects.map((x) => `${x.kind}:${x.subject}`).join(", ")})`,
        ) &&
        expect(
          mf.length === 1 && String(mf[0].detail).includes("[header-unparseable]"),
          "naming the rule that refused, and saying the command could not be judged",
        ) &&
        expect(
          noDefectOfKind(r.defects, ["cron-secret-in-command"]),
          "and ZERO cron-secret-in-command — an unjudgeable command is never reported as a found credential",
        ) &&
        expect(r.exitCode === 1, `the run still exits 1 — refusing to judge is not passing (got ${r.exitCode})`) &&
        pass;
    }
  }

  // -------------------------------------------------------------------------
  scenario("an UNNAMED PROD row carrying an inline key is STILL named as a credential — the jobname refusal is ADDITIVE");
  // -------------------------------------------------------------------------
  {
    // ⛔ 164.8.5-REVIEW-R2 CR-R2-01, AND IT IS THE WHOLE POINT OF THE FIXTURE
    // ROW BESIDE IT. `hygiene-red.json`'s `jobname-absent` row proves the
    // refusal can FIRE; nothing there could prove it does not REPLACE anything,
    // because that row carries no credential on purpose (one-rule isolation).
    // This scenario is the other half: a row with BOTH, requiring BOTH.
    //
    // Round 1 shipped a THROW here. `cron.job.jobname` is NULLable and
    // pg_cron's TWO-ARGUMENT `cron.schedule(schedule, command)` leaves it NULL,
    // `psql -At` renders NULL as the empty string, and `compareManifest` routed
    // the throw to a per-row `measure-fail` + `continue` — so an ordinary
    // pg_cron API call silently switched off EVERY credential rule for its row.
    // MEASURED before the fix: `measure-fail | prod: | …no usable jobname…` and
    // nothing else; the identical command under a jobname reported
    // `["x-service-key-literal","long-literal-in-headers"]`.
    const prod = loadFixture("cron-drift", "prod-ok.json");
    const red = loadFixture("cron-drift", "hygiene-red.json");
    if (!prod.ok || !red.ok) {
      pass = expect(false, prod.ok ? red.reason : prod.reason) && pass;
    } else {
      const leak = red.data.find((r) => r.rule === "x-service-key-literal");
      const rows = clone(prod.data);
      const target = rows.find((r) => r.jobname === "audit_log_cold_purge");
      if (target && leak) {
        target.command = leak.command;
        target.jobname = ""; // exactly what psql -At prints for a NULL jobname
      }
      const r = await driftRun(rows, driftFixturePath("manifest.json"), quiet);
      const onUnnamed = r.defects.filter((x) => x.subject === "prod:");
      const credential = onUnnamed.filter((x) => x.kind === "cron-secret-in-command");
      const refusal = onUnnamed.filter(
        (x) => x.kind === "measure-fail" && String(x.detail).includes("[jobname-absent]"),
      );
      pass =
        expect(
          leak !== undefined && target !== undefined,
          "PRECONDITION: hygiene-red.json carries an x-service-key-literal row and prod-ok.json carries audit_log_cold_purge",
        ) &&
        expect(
          credential.length === 1,
          `the credential is NAMED on the unnamed row — cron-secret-in-command:prod: (got ${credential.length}: ${r.defects.map((x) => `${x.kind}:${x.subject}`).join(", ")})`,
        ) &&
        expect(
          credential.length === 1 && String(credential[0].detail).includes("[x-service-key-literal]"),
          "naming the rule that found it, so the rotation remedy has evidence behind it",
        ) &&
        expect(
          refusal.length === 1,
          `and the scoping loss is reported BESIDE it as its own measure-fail (got ${refusal.length})`,
        ) &&
        expect(
          refusal.length === 1 && !String(refusal[0].detail).includes("[x-service-key-literal]"),
          "the two are SEPARATE defects — a refusal never carries a rotation remedy and a credential never hides inside one",
        ) &&
        expect(r.exitCode === 1, `the run exits 1 (got ${r.exitCode})`) &&
        pass;
    }
  }

  // -------------------------------------------------------------------------
  scenario("hygiene BYPASS: every enumerated shape fires at least one NAMED rule, and the apostrophe pair agrees");
  // -------------------------------------------------------------------------
  {
    // ⚠️ A SEPARATE FILE FROM `hygiene-red.json` ON PURPOSE. These rows are
    // MEASURED bypass shapes — spellings that returned zero violations from
    // every rule before this phase — and several legitimately trip more than
    // one rule now. `hygiene-red.json` asserts one-rule ISOLATION, so mixing
    // them would force either a weaker isolation assertion there or a payload
    // trimmed to fit here. Neither is worth it; the two files ask different
    // questions.
    //
    // ⛔ The assertion is "a NAMED rule fired", never "the command was quoted".
    const bypass = loadFixture("cron-drift", "hygiene-bypass.json");
    if (!bypass.ok) {
      pass = expect(false, bypass.reason) && pass;
    } else {
      const idsOf = (row) =>
        CRON_DRIFT_MOD.hygieneViolations(row.jobname, row.command).map((x) => x.slice(1, x.indexOf("]")));
      const silent = [];
      const unexpected = [];
      const forbidden = [];
      const incomplete = [];
      const quoted = [];
      let judged = 0;
      let asserted_not = 0;
      let asserted_all = 0;
      const byName = new Map();
      for (const row of bypass.data) {
        judged += 1;
        const ids = idsOf(row);
        byName.set(row.jobname, ids);
        if (ids.length === 0) silent.push(row.shape);
        else if (!ids.some((id) => (row.expect_any_of || []).includes(id))) {
          unexpected.push(`${row.shape}->[${ids.join(",")}]`);
        }
        // ⭐ `expect_not` — THE Q2 SCOPING DECISION, MEASURED RATHER THAN
        // ARGUED. `expect_any_of` alone cannot express "and NOT that other
        // rule", so the `header_region_only` row would pass while BOTH rules
        // fired — which is exactly the collision the decision to exclude header
        // regions from `long-token-anywhere` exists to prevent, and exactly what
        // would break the red rows' one-rule isolation.
        //
        // ⚠️ This row pins TODAY'S VALUES. The INVARIANT behind it —
        // `TOKEN_MIN === HEADERS_LITERAL_MAX`, without which a token in the gap
        // is caught by nobody — is pinned in prod-prober-wiring.test.ts.
        for (const id of row.expect_not || []) {
          asserted_not += 1;
          if (ids.includes(id)) forbidden.push(`${row.jobname}->${id}`);
        }
        // ⭐ `expect_all_of` — THE F2 DECISION, and the third thing a row can
        // say. `expect_any_of` is satisfied by ONE id, which is exactly the
        // reading that hid F2: a command with an unbalanced header region
        // reported `header-unparseable` ALONE, `header-unparseable` is the sole
        // `UNJUDGEABLE_RULE_IDS` member, so the run routed to `measure-fail` and
        // NO RULE NAMED THE TOKEN. "At least one rule fired" is true of that
        // state and says nothing about it.
        //
        // ⛔ THIS IS WHY THE ROW LIVES HERE AND NOT IN `hygiene-red.json`. That
        // file asserts one-rule ISOLATION so a red row is attributable; this one
        // must trip TWO. Isolation is a property of the RED file, not a thing
        // worth keeping at the cost of never naming the credential.
        for (const id of row.expect_all_of || []) {
          asserted_all += 1;
          if (!ids.includes(id)) incomplete.push(`${row.jobname}-> missing ${id} (got [${ids.join(",")}])`);
        }
        if (CRON_DRIFT_MOD.hygieneViolations(row.jobname, row.command).some((x) => x.includes(row.command))) {
          quoted.push(row.shape);
        }
      }
      const pairs = bypass.data.filter((r) => typeof r.expect_same_verdict_as === "string");
      const disagreeing = pairs
        .filter((r) => JSON.stringify(byName.get(r.jobname)) !== JSON.stringify(byName.get(r.expect_same_verdict_as)))
        .map((r) => `${r.jobname} vs ${r.expect_same_verdict_as}`);
      // ⛔ A pair that agrees on EMPTY proves nothing — it is the state before
      // this phase. The agreement must be on a NON-EMPTY verdict.
      const emptyPairs = pairs.filter((r) => (byName.get(r.jobname) || []).length === 0).map((r) => r.jobname);
      pass =
        expect(judged === bypass.data.length, `every bypass row was judged (${judged} of ${bypass.data.length})`) &&
        expect(
          silent.length === 0,
          `every MEASURED bypass shape now fires at least one rule (${silent.join(", ") || `all ${judged} fire`})`,
        ) &&
        expect(
          unexpected.length === 0,
          `and one of the rules it names (${unexpected.join(" ") || "every row matched its expect_any_of"})`,
        ) &&
        expect(
          asserted_not > 0,
          `at least one row carries an expect_not — without it the Q2 region-partition proof row is inert (${asserted_not} asserted)`,
        ) &&
        expect(
          forbidden.length === 0,
          `and no row fires a rule its expect_not forbids — the header-region token belongs to long-literal-in-headers ALONE (${forbidden.join(" ") || "none forbidden fired"})`,
        ) &&
        expect(
          asserted_all > 0,
          `at least one row carries an expect_all_of — without it the F2 unparseable-region row would pass on "header-unparseable" alone, which IS the defect (${asserted_all} asserted)`,
        ) &&
        expect(
          incomplete.length === 0,
          `and every expect_all_of id really fired — a credential sitting after a stray \`(\` must be NAMED by a rule, not merely routed to measure-fail (${incomplete.join(" ") || "every declared id fired"})`,
        ) &&
        expect(quoted.length === 0, `and NO verdict quotes the offending command (${quoted.join(", ") || "none"})`) &&
        expect(pairs.length >= 2, `the SPELLING pairs are present (${pairs.length} paired rows)`) &&
        expect(
          emptyPairs.length === 0,
          `and it agrees on a NON-EMPTY verdict — two clean readings would be the pre-phase state, not a proof (${emptyPairs.join(", ") || "non-empty"})`,
        ) &&
        expect(
          disagreeing.length === 0,
          // TWO pairs now, and each asks "does RESPELLING the same value change
          // the verdict?" — `$q$don't$q$` vs `$q$dont$q$` (criterion 4: an
          // apostrophe inside a dollar-quoted literal is not a delimiter), and
          // `DO '…'` vs `DO $$…$$` (CR-03: a single-quoted procedural body was
          // skipped as data by `literalsIn` AND never re-entered as code by
          // `codeSpans`, so it was a TOTAL blind spot).
          `every paired row produces the SAME verdict set as the row it names — respelling a value must not change what fires (${disagreeing.join(" ") || `all ${pairs.length} pairs identical`})`,
        ) &&
        pass;
    }
  }

  // -------------------------------------------------------------------------
  scenario("row ORDER, CRLF line endings and re-indentation are NOT drift (ws-collapse-v2)");
  // -------------------------------------------------------------------------
  {
    // ⛔ THE FIXTURE LOST ITS LITERAL CRLF BYTES IN 164.8.5-REVIEW CR-01, AND
    // THAT IS THE FINDING RATHER THAN A CONCESSION. `ws-collapse-v1` folded
    // NEWLINES into spaces, so this fixture could prove "not drift" by
    // RE-WRAPPING a single-line command onto several lines. Re-wrapping is
    // exactly the operation that lets a leading `--` swallow a body, so `v2`
    // treats a line break as the semantic byte it is and a re-wrap IS drift.
    //
    // What survives here is the invariant `v2` really holds: row ORDER,
    // RE-INDENTATION (tabs vs spaces), doubled intra-line spaces, and
    // leading/trailing padding. The CRLF half — `\r\n` and a lone `\r` both
    // normalising to `\n` — is asserted DIRECTLY on `normalizeCommand` below,
    // which is stronger than asserting it through a fixture: it names the
    // function under test.
    const prod = loadFixture("cron-drift", "prod-ok-shuffled-crlf.json");
    const n = CRON_DRIFT_MOD.normalizeCommand;
    if (!prod.ok) {
      pass = expect(false, prod.reason) && pass;
    } else {
      const lines = [];
      const r = await driftRun(prod.data, driftFixturePath("manifest.json"), (x) => lines.push(x));
      pass =
        expect(
          n("SELECT 1\r\nSELECT 2") === n("SELECT 1\nSELECT 2") && n("SELECT 1\rSELECT 2") === n("SELECT 1\nSELECT 2"),
          `CRLF and a lone CR both normalise to LF — a client that round-trips a command through DOS line endings has changed nothing that runs (${JSON.stringify(n("SELECT 1\r\nSELECT 2"))})`,
        ) &&
        expect(
          n("-- c\nDO $$ BEGIN PERFORM 1; END $$") !== n("-- c DO $$ BEGIN PERFORM 1; END $$"),
          "and RE-WRAPPING is drift: the same bytes with and without one line break normalise DIFFERENTLY, which is the whole of CR-01 — under v1 they were byte-equal and therefore hashed the same, so a working reaper and its all-comment no-op twin reported `0 differing`",
        ) &&
        expect(r.exitCode === 0, `reversed rows with tabs and doubled spaces exit 0 (got ${r.exitCode}; defects ${JSON.stringify(r.defects)})`) &&
        expect(
          noDefectOfKind(r.defects, ["cron-drift", "cron-secret-in-command", "manifest-invalid"]),
          "nothing at all is reported — the comparison is a jobname MAP lookup, so PROD row order is irrelevant by construction",
        ) &&
        expect(
          lines.some((l) => l.includes("3 PROD job(s) vs 3 manifest job(s), 0 differing")),
          "and the run still SAYS what it compared, rather than being silently green",
        ) &&
        pass;
    }
  }

  // -------------------------------------------------------------------------
  scenario("an ABSENT manifest is manifest-invalid, never 'no drift' (the SKIP-01 shape)");
  // -------------------------------------------------------------------------
  {
    const prod = loadFixture("cron-drift", "prod-ok.json");
    if (!prod.ok) {
      pass = expect(false, prod.reason) && pass;
    } else {
      const missing = driftFixturePath("manifest-THIS-FILE-DOES-NOT-EXIST.json");
      const r = await driftRun(prod.data, missing, quiet);
      const invalid = r.defects.filter((x) => x.kind === "manifest-invalid");
      pass =
        expect(r.exitCode === 1, `an absent oracle exits 1, never 0 (got ${r.exitCode})`) &&
        expect(invalid.length === 1, `exactly one manifest-invalid defect (got ${invalid.length})`) &&
        expect(
          typeof (invalid[0] || {}).remedy === "string" && (invalid[0] || {}).remedy === CRON_DRIFT_MOD.REMEDIES["manifest-invalid"],
          "carrying the manifest-invalid remedy",
        ) &&
        expect(
          noDefectOfKind(r.defects, ["cron-drift", "cron-secret-in-command"]),
          "and NO drift or hygiene verdict — with no oracle nothing was COMPARED, and a comparison that did not happen is not a comparison that passed. The PROD hygiene scan still ran (section 0, above every return); THESE rows are simply clean, which the three HOIST scenarios below prove by running the same path with DIRTY ones",
        ) &&
        pass;
    }
  }

  // -------------------------------------------------------------------------
  scenario("HOIST: the PROD credential scan fires with the oracle ABSENT");
  // -------------------------------------------------------------------------
  {
    // ⛔ THE DEFECT THAT REVERTED A WHOLE REPAIR. `84b21cb5` put oracle
    // validation ABOVE the PROD-side hygiene loop, so hand-editing the
    // committed manifest — the one thing this arm's own adversary can do —
    // turned the live credential scan OFF for all fourteen jobs. These three
    // scenarios drive the SAME dirty PROD rows through three different broken
    // oracle states and require the credential finding in every one.
    const prod = loadFixture("cron-drift", "prod-inline-key.json");
    if (!prod.ok) {
      pass = expect(false, prod.reason) && pass;
    } else {
      const missing = driftFixturePath("manifest-HOIST-NO-SUCH-FILE.json");
      const r = await driftRun(prod.data, missing, quiet);
      const invalid = r.defects.filter((x) => x.kind === "manifest-invalid");
      pass =
        expect(r.exitCode === 1, `an absent oracle over dirty rows exits 1 (got ${r.exitCode})`) &&
        expect(invalid.length === 1, `exactly one manifest-invalid (got ${invalid.length})`) &&
        expect(
          String((invalid[0] || {}).detail).includes("manifest-HOIST-NO-SUCH-FILE.json"),
          "naming the path it looked for",
        ) &&
        expect(
          r.defects.some((d) => d.kind === "cron-secret-in-command" && d.subject === "prod:match_engine_cron"),
          "AND the PROD credential is STILL reported — an unreadable oracle is not an off switch for the live scan",
        ) &&
        pass;
    }
  }

  // -------------------------------------------------------------------------
  scenario("HOIST: the PROD credential scan fires with the oracle STALE (schema_version bumped)");
  // -------------------------------------------------------------------------
  {
    const prod = loadFixture("cron-drift", "prod-inline-key.json");
    if (!prod.ok) {
      pass = expect(false, prod.reason) && pass;
    } else {
      const r = await driftRun(prod.data, driftFixturePath("manifest-schema-bumped.json"), quiet);
      const invalid = r.defects.filter((x) => x.kind === "manifest-invalid");
      pass =
        expect(r.exitCode === 1, `a schema-bumped oracle over dirty rows exits 1 (got ${r.exitCode})`) &&
        expect(invalid.length === 1, `exactly one manifest-invalid (got ${invalid.length})`) &&
        expect(
          String((invalid[0] || {}).detail).includes("schema_version"),
          "saying the schema is the reason no comparison happened",
        ) &&
        expect(
          r.defects.some((d) => d.kind === "cron-secret-in-command" && d.subject === "prod:match_engine_cron"),
          "AND the PROD credential is STILL reported — a stale oracle is not an off switch either",
        ) &&
        pass;
    }
  }

  // -------------------------------------------------------------------------
  scenario("HOIST: the PROD credential scan fires with the live marker MISMATCHED");
  // -------------------------------------------------------------------------
  {
    // Three things at once, and the third is the point: (a) a manifest captured
    // from one database compared against a reading from another is a
    // measure-fail, (b) it produces NO drift verdict, because a diff between two
    // databases is not drift, and (c) the credential in the rows actually read
    // is reported anyway.
    const prod = loadFixture("cron-drift", "prod-inline-key.json");
    const man = loadFixture("cron-drift", "manifest-inline-key.json");
    if (!prod.ok || !man.ok) {
      pass = expect(false, prod.ok ? man.reason : prod.reason) && pass;
    } else {
      const otherMarker = "quantalyze-fixture-OTHER";
      const r = await driftRun(prod.data, driftFixturePath("manifest-inline-key.json"), quiet, otherMarker);
      const mf = r.defects.filter((x) => x.kind === "measure-fail" && x.subject === "database marker");
      pass =
        expect(
          man.data.database_marker !== otherMarker,
          `PRECONDITION: the two markers genuinely differ (${man.data.database_marker} vs ${otherMarker})`,
        ) &&
        expect(r.exitCode === 1, `a marker mismatch exits 1, never 0 (got ${r.exitCode})`) &&
        expect(mf.length === 1, `exactly one measure-fail on the database marker (got ${mf.length})`) &&
        expect(
          String((mf[0] || {}).detail).includes(man.data.database_marker) &&
            String((mf[0] || {}).detail).includes(otherMarker),
          "naming BOTH markers — they are names a human chose, and the reader cannot tell which side is the surprise without both",
        ) &&
        expect(
          noDefectOfKind(r.defects, ["cron-drift"]),
          "and NO drift verdict at all — a diff between two DIFFERENT databases is not drift, it is a comparison that was never valid",
        ) &&
        expect(
          r.defects.some((d) => d.kind === "cron-secret-in-command" && d.subject === "prod:match_engine_cron"),
          "AND the PROD credential is STILL reported — the rows were really read, whatever database they came from",
        ) &&
        pass;
    }
  }

  // -------------------------------------------------------------------------
  scenario("WR-11: a manifest row whose command does not hash to its own sha is manifest-invalid naming the jobname");
  // -------------------------------------------------------------------------
  {
    // `manifest-sha-mismatch.json` is WR-11's exact adversary: a byte copy of
    // `manifest-inline-key.json` whose match_engine_cron `command` was
    // hand-edited to the CLEAN Vault-backed body while its `command_sha256`
    // was left describing the DIRTY one. The committed text looks tidy; the
    // sha still names the inline key. Without the binding this reports clean
    // on the manifest side and prints a diff about text nobody ever captured.
    const prod = loadFixture("cron-drift", "prod-inline-key.json");
    const man = loadFixture("cron-drift", "manifest-sha-mismatch.json");
    if (!prod.ok || !man.ok) {
      pass = expect(false, prod.ok ? man.reason : prod.reason) && pass;
    } else {
      const manRow = man.data.jobs.find((j) => j.jobname === "match_engine_cron");
      const derived = CRON_DRIFT_MOD.sha256Hex(CRON_DRIFT_MOD.normalizeCommand(manRow.command));
      const r = await driftRun(prod.data, driftFixturePath("manifest-sha-mismatch.json"), quiet);
      const invalid = r.defects.filter((x) => x.kind === "manifest-invalid");
      pass =
        expect(
          derived !== manRow.command_sha256,
          `PRECONDITION: the fixture really IS unbound (${derived.slice(0, 12)} vs ${String(manRow.command_sha256).slice(0, 12)}) — a bound fixture would make every assertion below vacuous`,
        ) &&
        expect(r.exitCode === 1, `an unbound manifest row exits 1 (got ${r.exitCode})`) &&
        expect(invalid.length === 1, `exactly one manifest-invalid (got ${invalid.length})`) &&
        expect(
          String((invalid[0] || {}).detail).includes("match_engine_cron"),
          "naming the row a reviewer has to re-capture",
        ) &&
        expect(
          String((invalid[0] || {}).detail).includes("command_sha256 it publishes") &&
            String((invalid[0] || {}).detail).includes(derived.slice(0, 12)) &&
            String((invalid[0] || {}).detail).includes(String(manRow.command_sha256).slice(0, 12)),
          "and naming BOTH 12-hex prefixes — the derived one and the published one",
        ) &&
        expect(
          r.defects.filter((d) => d.subject === "manifest:match_engine_cron").length === 0,
          "and NO manifest-side hygiene verdict about that row — the text it would have scanned was never captured, and a clean reading of fabricated text is worse than no reading",
        ) &&
        pass;
    }
  }

  // -------------------------------------------------------------------------
  scenario("HOIST: the PROD credential scan fires with the oracle HAND-EDITED (sha mismatch)");
  // -------------------------------------------------------------------------
  {
    // ⛔ THE FOURTH BROKEN-ORACLE STATE, and the one the reverted repair
    // actually created. WR-11's return is a NEW way to collapse the whole
    // result to `manifest-invalid`, so it is a new candidate off switch for
    // the live credential scan — and hand-editing the committed text is
    // precisely what this arm's adversary does. Same run as the scenario
    // above, asserted for the opposite thing, so that one neuter reddens one
    // of them and never both.
    const prod = loadFixture("cron-drift", "prod-inline-key.json");
    const man = loadFixture("cron-drift", "manifest-sha-mismatch.json");
    if (!prod.ok || !man.ok) {
      pass = expect(false, prod.ok ? man.reason : prod.reason) && pass;
    } else {
      // ⛔ ONE ASSERTION, ON PURPOSE (D3). Asserting the `manifest-invalid`
      // HERE as well would make this scenario a SECOND observer of the WR-11
      // binding, so neutering that binding would redden two scenarios and one
      // RED would be credited to two controls. MEASURED while building this
      // plan's matrix: with that extra assertion present, row 7 reddened this
      // scenario too. The precondition below keeps the scenario honest about
      // WHICH state it is driving without reading the control's verdict — it
      // hashes the fixture itself, so it survives any neuter of the binding
      // and fails only if the fixture stops being hand-edited.
      const manRow = man.data.jobs.find((j) => j.jobname === "match_engine_cron");
      const derived = CRON_DRIFT_MOD.sha256Hex(CRON_DRIFT_MOD.normalizeCommand(manRow.command));
      const r = await driftRun(prod.data, driftFixturePath("manifest-sha-mismatch.json"), quiet);
      pass =
        expect(
          derived !== manRow.command_sha256,
          `PRECONDITION: the oracle really is HAND-EDITED (${derived.slice(0, 12)} vs ${String(manRow.command_sha256).slice(0, 12)}) — against a bound oracle this would be the ordinary path, not the fourth broken state`,
        ) &&
        expect(
          r.defects.some((d) => d.kind === "cron-secret-in-command" && d.subject === "prod:match_engine_cron"),
          "AND the PROD credential is STILL reported — a HAND-EDITED oracle is not an off switch either, which is the exact regression that reverted the first repair",
        ) &&
        pass;
    }
  }

  // -------------------------------------------------------------------------
  scenario("HOIST: the PROD credential scan fires with the oracle STALE (normalization superseded)");
  // -------------------------------------------------------------------------
  {
    // ⛔ [164.5.1-07] THE FIFTH `invalid()`-ADJACENT STATE, AND THE ONE THAT
    // ACTUALLY FIRED IN PRODUCTION. `compareManifest` reaches `invalid()` by
    // several independent routes — absent oracle, schema_version bump,
    // sha-mismatch/hand-edit — and each is a separate candidate off switch
    // for the live credential scan. The three HOIST scenarios above cover
    // absent, schema-bumped and hand-edited; this is the NORMALIZATION
    // route, the one the 2026-09-11 incident actually took: the committed
    // manifest still declared `ws-collapse-v1` while this arm's exported
    // `NORMALIZATION` had moved to `ws-collapse-v2`, so `compareManifest`
    // performed NO comparison at all for weeks. An HOURLY PRODUCTION PROBE
    // caught it that day; nothing in CI did until [164.5.1-07]'s contract
    // test (`src/__tests__/prod-prober-wiring.test.ts`).
    const prod = loadFixture("cron-drift", "prod-inline-key.json");
    const man = loadFixture("cron-drift", "manifest-normalization-stale.json");
    if (!prod.ok || !man.ok) {
      pass = expect(false, prod.ok ? man.reason : prod.reason) && pass;
    } else {
      // ⛔ FIXTURE-INTEGRITY PRECONDITION, hashed from the fixture itself —
      // not from the control's verdict — following the sha-mismatch
      // scenario's own shape above. It survives any neuter of the branch
      // under test and fails only if the fixture stops being stale.
      const r = await driftRun(prod.data, driftFixturePath("manifest-normalization-stale.json"), quiet);
      const invalid = r.defects.filter((x) => x.kind === "manifest-invalid");
      pass =
        expect(
          man.data.normalization !== CRON_DRIFT_MOD.NORMALIZATION,
          `PRECONDITION: the fixture really IS stale (${man.data.normalization} vs ${CRON_DRIFT_MOD.NORMALIZATION}) — a fresh fixture would make this the ordinary path, not a broken-oracle state`,
        ) &&
        expect(r.exitCode === 1, `a normalization-stale oracle over dirty rows exits 1 (got ${r.exitCode})`) &&
        expect(invalid.length === 1, `exactly one manifest-invalid (got ${invalid.length})`) &&
        expect(
          String((invalid[0] || {}).detail).includes("ws-collapse-v1"),
          "naming the superseded normalization value — the NORMALIZATION route, not some other invalidity",
        ) &&
        expect(
          r.defects.some((d) => d.kind === "cron-secret-in-command" && d.subject === "prod:match_engine_cron"),
          "AND the PROD credential is STILL reported — a normalization-stale oracle is not an off switch either",
        ) &&
        expect(
          noDefectOfKind(r.defects, ["cron-drift"]),
          "and ZERO cron-drift — no comparison happened, so a drift verdict from an uncomparable oracle would be a fabricated measurement",
        ) &&
        pass;
    }
  }

  // -------------------------------------------------------------------------
  scenario("MARKER MANDATORY: compareManifest called without a liveMarker is a measure-fail, never a pass");
  // -------------------------------------------------------------------------
  {
    // A DIRECT call, deliberately: `run()` guards the marker itself, so this is
    // the only way to prove the FUNCTION refuses rather than the caller. Both
    // inputs are the CLEAN ones — the pair that produces zero defects with a
    // marker — so the single defect below can only come from the missing marker.
    const prod = loadFixture("cron-drift", "prod-ok.json");
    const man = loadFixture("cron-drift", "manifest.json");
    if (!prod.ok || !man.ok) {
      pass = expect(false, prod.ok ? man.reason : prod.reason) && pass;
    } else {
      const r = CRON_DRIFT_MOD.compareManifest(man.data, prod.data, {});
      const control = CRON_DRIFT_MOD.compareManifest(man.data, prod.data, { liveMarker: man.data.database_marker });
      pass =
        expect(
          r.defects.length === 1,
          `exactly one defect with no marker in hand (got ${r.defects.map((x) => x.kind).join(", ") || "none"})`,
        ) &&
        expect(
          (r.defects[0] || {}).kind === "measure-fail" && (r.defects[0] || {}).subject === "database marker",
          `and it is a measure-fail on the database marker (got ${(r.defects[0] || {}).kind} / ${(r.defects[0] || {}).subject})`,
        ) &&
        // ⛔ THE LEG THAT MAKES THIS CONTROL SEPARABLE. Without it, deleting the
        // mandatory-marker guard leaves this scenario GREEN: an empty marker
        // would fall through to the marker COMPARISON and be reported as a
        // mismatch — same kind, same subject, same count, and a sentence that
        // is not true. "Provenance was never established" and "these are two
        // different databases" are different findings, and the neuter matrix
        // can only attribute a RED to one control if they read differently.
        expect(
          String((r.defects[0] || {}).detail).includes("never established"),
          `and it says the marker was never ESTABLISHED, not that two databases disagree (got: ${String((r.defects[0] || {}).detail).slice(0, 70)}…)`,
        ) &&
        expect(
          control.defects.length === 0,
          `CONTROL: the SAME two inputs WITH the marker produce zero defects (got ${control.defects.map((x) => x.kind).join(", ") || "none"}) — so the defect above is the missing marker and nothing else`,
        ) &&
        pass;
    }
  }

  // -------------------------------------------------------------------------
  scenario("a drift defect RECORDS both readings and both shas (D-15 — which side moved)");
  // -------------------------------------------------------------------------
  {
    const prod = loadFixture("cron-drift", "prod-schedule-moved.json");
    const man = loadFixture("cron-drift", "manifest.json");
    if (!prod.ok || !man.ok) {
      pass = expect(false, prod.ok ? man.reason : prod.reason) && pass;
    } else {
      const r = await driftRun(prod.data, driftFixturePath("manifest.json"), quiet);
      const d = r.defects.find((x) => x.kind === "cron-drift") || {};
      const detail = String(d.detail || "");
      pass =
        expect(r.defects.length === 1 && d.kind === "cron-drift", `exactly one cron-drift (got ${r.defects.map((x) => x.kind).join(", ")})`) &&
        expect(detail.includes(`manifest captured ${man.data.captured_at}`), "the detail carries the manifest's captured_at — cron.job has no updated_at, so this is the only ordering evidence that exists") &&
        expect(detail.includes(`(marker ${man.data.database_marker})`), "and the database marker the capture came from") &&
        expect(detail.includes("PROD now sha "), "and PROD's current sha beside the manifest's") &&
        expect(detail.includes("changed: schedule"), "and WHICH field moved") &&
        expect(detail.includes("(schedule 0 * * * * → 5 * * * *)"), "spelled out both ways round") &&
        expect(
          detail.includes("reading 1: PROD moved after the capture"),
          "READING 1 verbatim — the report never guesses which side moved",
        ) &&
        expect(
          detail.includes("reading 2: the manifest was updated ahead of PROD"),
          "READING 2 verbatim, with its own remedy",
        ) &&
        pass;
    }
  }

  // -------------------------------------------------------------------------
  scenario("hygiene RED: every rule fires on its own fixture row, and the id sets match exactly");
  // -------------------------------------------------------------------------
  {
    const red = loadFixture("cron-drift", "hygiene-red.json");
    if (!red.ok) {
      pass = expect(false, red.reason) && pass;
    } else {
      const missed = [];
      const overlapping = [];
      // ⛔ A COUNTED ROW AXIS, NOT A HAND-TYPED TOTAL. The old assertion was
      // `red.data.length === 10`, a literal that equalled the rule count only
      // by a one-row-per-rule coincidence — a rule needing two red rows broke
      // it, and bumping the literal to match would have been the fix that
      // measures nothing. `judged` counts the rows this loop actually reached,
      // so a row skipped for any reason fails here rather than passing quietly.
      let judged = 0;
      for (const row of red.data) {
        judged += 1;
        const v = CRON_DRIFT_MOD.hygieneViolations(row.jobname, row.command);
        const ids = v.map((x) => x.slice(1, x.indexOf("]")));
        // ⚠️ THE JOBNAME, NOT JUST THE RULE ID. A rule with several red rows —
        // `pg-password` has one per detection ARM — reports the same sentence
        // whichever row went silent, so the failure could not be attributed to
        // the arm that broke. MEASURED: neutering the masked `:=` arm and
        // neutering the libpq-URI arm produced BYTE-IDENTICAL output.
        if (!ids.includes(row.rule)) missed.push(`${row.rule} (${row.jobname})`);
        if (ids.length !== 1) overlapping.push(`${row.rule}->[${ids.join(",")}]`);
        if (v.some((x) => x.includes(row.command))) missed.push(`${row.rule} (QUOTED THE COMMAND)`);
      }
      const fixtureIds = [...new Set(red.data.map((x) => x.rule))].sort();
      const armIds = [...CRON_DRIFT_MOD.HYGIENE_RULE_IDS].sort();

      // ⛔ THE UNBALANCED ROW'S VALUE LENGTH IS LOAD-BEARING, AND UNTIL NOW IT
      // WAS ONLY DOCUMENTED. Wave 4 measured that with a SHORT value both
      // spellings of `fixture_unbalanced_headers_job` return just
      // `["header-unparseable"]`, so the `continue` that stops the header-value
      // walks descending into an unparseable region becomes a control that
      // CANNOT FAIL — neutering it changes nothing and the self-test stays
      // green. That wave shipped a 37-character value and a `note` saying why,
      // but a `note` cannot fail: MEASURED 2026-09-11, shortening the value
      // back to 10 characters passed 69/69 at exit 0. This assertion is that
      // note made falsifiable, and it is the accepted residual wave 4 routed
      // here because `run.mjs` was frozen for its own wave.
      //
      // The length is DERIVED, never hand-typed: the header value is a `||`
      // chain of short operands (split so no credential-shaped token is typed
      // whole into a public repo), so the guard sums the literal contents that
      // follow the header NAME rather than reading any single one.
      const UNBALANCED_JOB = "fixture_unbalanced_headers_job";
      const unbalancedRow = red.data.find((x) => x.jobname === UNBALANCED_JOB);
      const unbalancedTail = unbalancedRow ? unbalancedRow.command.split("'X-Trace',")[1] : undefined;
      const unbalancedDerived =
        unbalancedTail === undefined
          ? -1
          : (unbalancedTail.match(/'[^']*'/g) || []).reduce((n, lit) => n + lit.length - 2, 0);
      const unbalancedMessage =
        unbalancedRow === undefined
          ? `the red fixture still carries ${UNBALANCED_JOB} — the row whose value length keeps the unparseable-region skip falsifiable`
          : unbalancedTail === undefined
            ? `${UNBALANCED_JOB}'s command still anchors its header value on 'X-Trace' — the guard below cannot measure a value it cannot find`
            : `and ${UNBALANCED_JOB}'s header value still DERIVES at least HEADERS_LITERAL_MAX characters (${unbalancedDerived} vs ${CRON_DRIFT_MOD.HEADERS_LITERAL_MAX}) — shorten it and neutering the unparseable-region skip stops reddening anything, which is how that control silently became unfalsifiable once already`;
      pass =
        expect(
          missed.length === 0,
          `every red row fires the rule it names (${missed.join(", ") || `all ${judged} rows fired`})`,
        ) &&
        expect(
          overlapping.length === 0,
          `and fires ONLY that rule — red-fixture ISOLATION, the lint-sql-gates idiom (${overlapping.join(" ") || "each row isolates one rule"})`,
        ) &&
        expect(judged === red.data.length, `every row in the fixture was judged (${judged} of ${red.data.length})`) &&
        expect(
          red.data.length >= CRON_DRIFT_MOD.HYGIENE_RULE_IDS.length,
          `the fixture carries at least one row per rule (${red.data.length} rows vs ${CRON_DRIFT_MOD.HYGIENE_RULE_IDS.length} rules)`,
        ) &&
        expect(
          JSON.stringify(fixtureIds) === JSON.stringify(armIds),
          `the fixture's rule ids are EXACTLY the arm's HYGIENE_RULE_IDS — a rule added without a red row, or a red row whose rule was deleted, fails here (fixture [${fixtureIds.join(", ")}] vs arm [${armIds.join(", ")}])`,
        ) &&
        expect(unbalancedDerived >= CRON_DRIFT_MOD.HEADERS_LITERAL_MAX, unbalancedMessage) &&
        pass;
    }
  }

  // -------------------------------------------------------------------------
  scenario("hygiene GREEN: every ACHIEVABLE Vault-backed shape produces ZERO violations");
  // -------------------------------------------------------------------------
  {
    // The false-positive calibration, and it is not a formality: a rule that
    // fires on the configuration we want people to adopt is worse than no rule,
    // because it teaches the reader to ignore the whole class. The
    // `'Bearer ' || <expr>` control below is the one that forced the header
    // rules to test the LITERAL'S LENGTH rather than merely its presence.
    const green = loadFixture("cron-drift", "hygiene-green.json");
    if (!green.ok) {
      pass = expect(false, green.reason) && pass;
    } else {
      const flagged = green.data
        .map((g) => ({ jobname: g.jobname, v: CRON_DRIFT_MOD.hygieneViolations(g.jobname, g.command) }))
        .filter((x) => x.v.length > 0);
      pass =
        expect(green.data.length >= 5, `at least five green controls (got ${green.data.length})`) &&
        expect(
          green.data.some((g) => g.jobname === "match_engine_cron" && g.command.includes("vault.decrypted_secrets")),
          "including the Vault-backed match_engine_cron body itself — the exact shape jobid 1 was re-scheduled onto on 2026-09-01",
        ) &&
        expect(
          green.data.some((g) => g.command.includes("'Bearer ' ||")),
          "and the 'Bearer ' || <expr> concatenation, which a presence-only Authorization rule would have flagged",
        ) &&
        expect(
          flagged.length === 0,
          `no achievable shape is flagged (${flagged.map((x) => `${x.jobname}: ${x.v.join(" ")}`).join(" | ") || "all clean"})`,
        ) &&
        pass;
    }
  }

  // -------------------------------------------------------------------------
  scenario(
    "DERIVED LENGTH is calibrated: 'Bearer ' || (SELECT …) sums below HEADER_LITERAL_MIN while a split key sums above it",
  );
  // -------------------------------------------------------------------------
  {
    // ⛔ THE FALSE-POSITIVE DIRECTION IS THE ONE THAT MATTERS HERE. The naive
    // derived sum — every literal up to the next depth-0 comma, which is what
    // the review finding literally asked for — MEASURES 28 on the achievable
    // Vault-backed `'Bearer ' || (SELECT decrypted_secret FROM
    // vault.decrypted_secrets WHERE name = 'analytics_service_key')` shape:
    // `'Bearer '` (7) plus the secret's NAME (21). That fires on committed,
    // correct configuration. Refusing to descend into `(SELECT …)` is what
    // makes it 7, and this scenario is the control for that refusal.
    const green = loadFixture("cron-drift", "hygiene-green.json");
    if (!green.ok) {
      pass = expect(false, green.reason) && pass;
    } else {
      const idsOf = (job, cmd) => CRON_DRIFT_MOD.hygieneViolations(job, cmd).map((x) => x.slice(1, x.indexOf("]")));
      const HEADER_IDS = ["x-service-key-literal", "authorization-literal", "apikey-literal", "long-literal-in-headers"];
      const bearer = green.data.find((g) => g.command.includes("'Bearer ' ||"));
      const split =
        "SELECT net.http_post(url := 'https://x.invalid/a', headers := jsonb_build_object('X-Service-Key', 'FAKE-key-' || '0123456789ab'), body := '{}'::jsonb)";
      const bearerIds = bearer ? idsOf(bearer.jobname, bearer.command) : ["<no Bearer control in hygiene-green.json>"];
      const splitIds = idsOf("fixture_split_key_job", split);

      // The CORRECTION's measurement, kept as a permanent control rather than a
      // note in a plan: `scanSql` alone masks a top-level `DO $body$ … $body$`
      // as ONE string, so a masked-only rule reads the flagship job — and four
      // of the fourteen committed commands — as having no body at all.
      const mec = green.data.find((g) => g.jobname === "match_engine_cron");
      const spans = mec ? CRON_DRIFT_MOD.codeSpans(mec.command) : [];

      pass =
        expect(
          bearer !== undefined && bearerIds.every((id) => !HEADER_IDS.includes(id)),
          `the 'Bearer ' || (SELECT …) shape derives BELOW the threshold and fires no header rule (${JSON.stringify(bearerIds)})`,
        ) &&
        expect(
          splitIds.includes("x-service-key-literal"),
          `while '<prefix>' || '<suffix>' under the SAME threshold DOES fire — the sum is over operands, not over the first literal (${JSON.stringify(splitIds)})`,
        ) &&
        expect(
          spans.length === 2,
          `codeSpans re-enters the DO body of the Vault-backed match_engine_cron command: 2 spans (got ${spans.length})`,
        ) &&
        expect(
          spans.length === 2 && spans[1].masked.includes("vault.decrypted_secrets"),
          "and the body's Vault read is visible on the SECOND span's MASKED text — a rule reading only scanSql(cmd).masked would see an empty command here",
        ) &&
        pass;
    }
  }

  // -------------------------------------------------------------------------
  scenario("vault-absent TRI-STATE on the fixture snapshot: reaching an EXECUTING Vault read is ACCEPTED, mentioning one is REJECTED");
  // -------------------------------------------------------------------------
  {
    // ⛔ THE RULE THAT SERVES TWO PHASES PULLING OPPOSITE WAYS (D2). 164.5.1
    // needs `SELECT public.match_engine_cron_tick();` ACCEPTED — a command with
    // no Vault reference in it at all. This phase needs a command that names the
    // table only in a comment or a literal REJECTED. `text.includes(...)` got
    // BOTH wrong in the same direction, and it is the shape the rule had until
    // this plan.
    //
    // ⚠️ RESOLVED AGAINST A FIXTURE SNAPSHOT, NOT THE REAL ONE. Phase 164.8.6
    // edits `match_engine_cron_tick`; a scenario asserting "a comment-only
    // mention is rejected" must not be able to go red because a different phase
    // changed a different function. The REAL snapshot has its own scenario
    // directly below, and that coupling is deliberate.
    const fnDir = join(FIXTURE_ROOT, "cron-drift", "functions");
    const REQUIRED_FIXTURE_FILES = [
      "fixture_vault_reader.sql",
      "fixture_wrapper.sql",
      "fixture_comment_only.sql",
      "fixture_literal_only.sql",
      "fixture_nondollar_body.sql",
      // The F6 depth-memoisation chain. Deleting any link shortens it below
      // `CALLABLE_DEPTH_MAX` and the ACCEPT row below stops measuring anything.
      "fixture_chain_1.sql",
      "fixture_chain_2.sql",
      "fixture_chain_3.sql",
      "fixture_chain_4.sql",
      "fixture_chain_5.sql",
      "fixture_shared.sql",
    ];
    // ⛔ A MISSING FIXTURE IS A FAIL, NEVER A SKIP (S2). Without this, deleting
    // `fixture_vault_reader.sql` would turn the ACCEPT rows below into
    // "unknown callable → REJECT" and the scenario would pass for exactly the
    // wrong reason.
    const missingFiles = REQUIRED_FIXTURE_FILES.filter((f) => !existsSync(join(fnDir, f)));

    const idsOf = (cmd) =>
      CRON_DRIFT_MOD.hygieneViolations("match_engine_cron", cmd, { functionsDir: fnDir }).map((x) =>
        x.slice(1, x.indexOf("]")),
      );
    const sentencesOf = (cmd) =>
      CRON_DRIFT_MOD.hygieneViolations("match_engine_cron", cmd, { functionsDir: fnDir });

    const ACCEPT = [
      ["a public-qualified call to a committed Vault reader", "SELECT public.fixture_vault_reader();"],
      ["an UNQUALIFIED call, resolved TRANSITIVELY through a wrapper", "SELECT fixture_wrapper();"],
      ["the read spelled inline inside a DO body (span recursion)", "DO $$ BEGIN PERFORM 1 FROM vault.decrypted_secrets; END $$"],
      // ⛔ F6 (2). `fixture_chain_1` walks five links to `fixture_shared`, which
      // lands AT `CALLABLE_DEPTH_MAX` with its own callee truncated. The SECOND
      // call resolves `fixture_shared` at depth 0, where its Vault-reading
      // callee is one edge away. `visited` used to be a Set, so the truncated
      // depth-5 answer memoised `false` and the depth-0 approach returned the
      // memo WITHOUT exploring — `vault-absent` firing on a command that does
      // reach Vault. It is now a Map of name -> shallowest depth explored.
      //
      // ⚠️ ORDER IS LOAD-BEARING: the deep path must run FIRST, which is why
      // `fixture_chain_1` is named before `fixture_shared` in the command text
      // (`calleesOn` returns names in source order). Reversing them would make
      // the row pass under the Set too.
      [
        "a node reached at the DEPTH CAP and then again with budget to spare — the memo must not survive the shallower approach",
        "SELECT public.fixture_chain_1(); SELECT public.fixture_shared();",
      ],
    ];
    const REJECT = [
      ["a callable whose body mentions the table only in a comment", "SELECT public.fixture_comment_only();"],
      ["a callable whose body mentions it only inside a literal", "SELECT public.fixture_literal_only();"],
      ["a callable with no file in the snapshot at all", "SELECT public.fixture_unknown();"],
      ["the table named in a `--` comment on the command itself", "SELECT 1 -- vault.decrypted_secrets"],
      ["the table named inside a single-quoted literal", "SELECT 'FROM vault.decrypted_secrets'"],
      ["the table named inside a DOLLAR-quoted literal", "SELECT $q$FROM vault.decrypted_secrets$q$"],
      // ⛔ F6. `fixture_nondollar_body.sql` DOES read Vault, in a single-quoted
      // `AS '…'` body the snapshot reader does not expose. REJECT is the right
      // answer — loud, and in the safe direction — but before F6 the verdict
      // carried NO mention of the skip, so the operator read "reaches no Vault
      // read" when the truth was "this arm did not read one definition".
      ["a callable whose body is not dollar-quoted, so the resolver never saw it", "SELECT public.fixture_nondollar_body();"],
    ];
    const wronglyRejected = ACCEPT.filter(([, cmd]) => idsOf(cmd).includes("vault-absent")).map(([why]) => why);
    const wronglyAccepted = REJECT.filter(([, cmd]) => !idsOf(cmd).includes("vault-absent")).map(([why]) => why);
    const quoted = [...ACCEPT, ...REJECT]
      .filter(([, cmd]) => sentencesOf(cmd).some((v) => v.includes(cmd)))
      .map(([why]) => why);
    const unknownSentence = sentencesOf("SELECT public.fixture_unknown();").join(" ");
    const nonDollarSentence = sentencesOf("SELECT public.fixture_nondollar_body();").join(" ");

    pass =
      expect(
        missingFiles.length === 0,
        `PRECONDITION: the fixture snapshot is complete (${missingFiles.join(", ") || `all ${REQUIRED_FIXTURE_FILES.length} present`}) — a missing file would make the ACCEPT rows pass as REJECTs`,
      ) &&
      expect(
        wronglyRejected.length === 0,
        `every command that REACHES an executing Vault read is accepted (${wronglyRejected.join(" | ") || `all ${ACCEPT.length} accepted`})`,
      ) &&
      expect(
        wronglyAccepted.length === 0,
        `and every command that merely MENTIONS one is rejected — this is what \`text.includes()\` could not do (${wronglyAccepted.join(" | ") || `all ${REJECT.length} rejected`})`,
      ) &&
      expect(
        unknownSentence.includes("fixture_unknown"),
        // ⛔ F7. This read `${unknownSentence.slice(0, 0) || "named"}`, which is
        // `"" || "named"` — ALWAYS the literal `"named"`. The assertion was
        // sound; its failure message could not report what it actually saw, so
        // a red here told the reader nothing. `slice(0, 0)` is almost certainly
        // a `slice(0, N)` whose N was lost in an edit.
        `an unresolvable callable is NAMED in the sentence, so the reader knows what could not be judged (${unknownSentence.slice(0, 220) || "NO SENTENCE AT ALL"})`,
      ) &&
      expect(
        // ⛔ F6. A definition the snapshot reader does not expose was dropped
        // SILENTLY: no body contributed, and no `unresolved` entry either, so
        // the sentence could not say it had skipped anything. A skip nobody is
        // told about is the same shape as a rule that cannot fire.
        nonDollarSentence.includes("fixture_nondollar_body") && nonDollarSentence.includes("not dollar-quoted"),
        `and so is a callable whose body the snapshot reader does not expose, WITH the reason — "could not be shown to read Vault" is a different claim from "has no file" (${nonDollarSentence.slice(0, 220) || "NO SENTENCE AT ALL"})`,
      ) &&
      expect(
        quoted.length === 0,
        `and NO sentence quotes the command it judged (${quoted.join(" | ") || "none"})`,
      ) &&
      pass;
  }

  // -------------------------------------------------------------------------
  scenario("vault-absent against the REAL snapshot: the 164.5.1 command SELECT public.match_engine_cron_tick(); is ACCEPTED");
  // -------------------------------------------------------------------------
  {
    // ⛔ THIS IS THE `[164.7-VAULT-ABSENT-RULE]` COLLISION, MEASURED EVERY RUN
    // RATHER THAN ARGUED IN A PLAN. Phase 164.5.1 will re-point PROD's cron.job
    // jobid 1 onto exactly this command. If this rule rejected it, the hourly
    // prober would fire `cron-secret-in-command` on correct production
    // configuration from the moment that repoint lands — and 164.5.1 would have
    // no way to know until it did.
    //
    // ⚠️ NO `functionsDir` OVERRIDE HERE, ON PURPOSE. This is the ONE scenario
    // that resolves against `supabase/schema/functions/` — the real, committed,
    // `@generated` snapshot.
    //
    // ⛔ IF THIS GOES RED, THE CAUSE IS ONE OF TWO THINGS AND NEITHER IS "the
    // scenario is flaky": either Phase 164.8.6 removed the Vault read from
    // `match_engine_cron_tick`'s body, or somebody changed that function without
    // running `npm run schema:functions`. Fix the cause; do not point this
    // scenario at a fixture.
    const TICK_COMMAND = "SELECT public.match_engine_cron_tick();";
    const TICK_FILE = join(CRON_DRIFT_MOD.FUNCTIONS_DIR, "match_engine_cron_tick.sql");
    const v = CRON_DRIFT_MOD.hygieneViolations("match_engine_cron", TICK_COMMAND);
    // CONTROL: the same command judged against a snapshot that does NOT contain
    // the tick IS rejected — so the green above is a real resolution, not a rule
    // that accepts everything.
    const control = CRON_DRIFT_MOD.hygieneViolations("match_engine_cron", TICK_COMMAND, {
      functionsDir: join(FIXTURE_ROOT, "cron-drift", "functions"),
    });
    pass =
      expect(
        existsSync(TICK_FILE),
        `PRECONDITION: the real snapshot carries match_engine_cron_tick.sql at ${TICK_FILE} — its absence is a FAIL, not a skip`,
      ) &&
      expect(
        v.length === 0,
        `the 164.5.1 command trips NO hygiene rule against the real snapshot (${v.join(" ") || "clean"})`,
      ) &&
      expect(
        control.some((x) => x.startsWith("[vault-absent]")),
        `CONTROL: the SAME command against a snapshot without that function IS rejected (${control.map((x) => x.slice(1, x.indexOf("]"))).join(", ") || "NOTHING FIRED — the rule accepts everything"})`,
      ) &&
      pass;
  }

  // -------------------------------------------------------------------------
  scenario("F3: a MISSING functions snapshot refuses ONE ROW, and every other row's credential finding SURVIVES");
  // -------------------------------------------------------------------------
  {
    // ⛔ ABSENCE OF THE INSTRUMENT IS NOT ABSENCE OF THE FINDING. If the
    // resolver answered "no Vault read" when its snapshot directory is gone, a
    // deleted or renamed `supabase/schema/functions/` would make the flagship
    // job fire `cron-secret-in-command` hourly on correct configuration; if it
    // answered "reads Vault", a deleted snapshot would silently switch the rule
    // off. It throws instead — the verdict that says a measurement did not
    // happen.
    //
    // ⛔ BUT THE THROW USED TO TAKE THE WHOLE RUN WITH IT (164.8.5-REVIEW F3),
    // AND THIS SCENARIO USED TO BE UNABLE TO SEE THAT. It ran on `prod-ok.json`
    // — three CLEAN rows — and asserted the ABSENCE of `cron-secret-in-command`.
    // That is unfalsifiable and points the wrong way: clean rows produce no
    // credential finding whether or not the throw discards one. The fixture is
    // now a LEAKING row beside the flagship, and the assertion is that the
    // credential line is STILL THERE.
    //
    // MEASURED before the fix: `["cron-secret-in-command:prod:…",
    // "manifest-invalid:…"]` became a THROW, i.e. one generic arm-level
    // measure-fail, and the credential line — the signal, in a workflow that
    // exits 0 on everything else — was gone.
    const prod = loadFixture("cron-drift", "prod-leaky-plus-match.json");
    if (!prod.ok) {
      pass = expect(false, prod.reason) && pass;
    } else {
      const LEAKY = "retention_compute_jobs_done";
      const absent = join(FIXTURE_ROOT, "cron-drift", "functions-this-directory-does-not-exist");
      // ⛔ AN ABSENT MANIFEST PATH ON PURPOSE, so the expected defect set is
      // exactly the review's measured one: the credential, the refusal, and
      // `manifest-invalid`. A matching oracle would add drift noise that could
      // mask a regression here.
      const missingManifest = driftFixturePath("manifest-THIS-FILE-DOES-NOT-EXIST.json");
      const r = await driftRun(prod.data, missingManifest, quiet, undefined, absent);
      // CONTROL: the SAME rows and the SAME manifest path WITH the snapshot
      // present — so the measure-fail is attributable to the missing directory
      // and to nothing else, and the credential finding is not an artefact of it.
      const rControl = await driftRun(prod.data, missingManifest, quiet);
      const mf = r.defects.filter((x) => x.kind === "measure-fail");
      const secrets = r.defects.filter((x) => x.kind === "cron-secret-in-command");
      const controlSecrets = rControl.defects.filter((x) => x.kind === "cron-secret-in-command");
      pass =
        expect(!existsSync(absent), `PRECONDITION: ${absent} really is absent`) &&
        expect(
          controlSecrets.length === 1 && String(controlSecrets[0].subject) === `prod:${LEAKY}`,
          `PRECONDITION: with the snapshot present the fixture reports exactly one credential, on ${LEAKY} (got ${rControl.defects.map((x) => `${x.kind}:${x.subject}`).join(", ") || "nothing"}) — a fixture that leaks nothing would make the assertion below unfalsifiable, which is what this scenario used to be`,
        ) &&
        expect(
          mf.length === 1 && String(mf[0].subject) === "prod:match_engine_cron",
          `exactly one measure-fail, SCOPED TO THE ROW that could not be judged (got ${r.defects.map((x) => `${x.kind}:${x.subject}`).join(", ") || "no defects at all"})`,
        ) &&
        expect(
          mf.length === 1 && String(mf[0].detail).includes("functions snapshot directory"),
          "naming the snapshot directory as the thing that could not be measured",
        ) &&
        expect(
          secrets.length === 1 && String(secrets[0].subject) === `prod:${LEAKY}`,
          `and the OTHER row's credential finding SURVIVES the refusal (got ${secrets.map((x) => x.subject).join(", ") || "NOTHING — the throw discarded it, which is F3"})`,
        ) &&
        expect(
          r.defects.some((x) => x.kind === "manifest-invalid"),
          "and the defects collected AFTER the refused row survive too — the loop continued rather than unwinding",
        ) &&
        expect(r.exitCode === 1, `the run exits 1 — refusing to measure is not passing (got ${r.exitCode})`) &&
        expect(
          rControl.defects.every((x) => x.kind !== "measure-fail"),
          `CONTROL: the same run WITH the snapshot present has NO measure-fail (got ${rControl.defects.map((x) => x.kind).join(", ")})`,
        ) &&
        expect(
          // ⛔ BOTH HYGIENE LOOPS, SEPARATELY. Section (0) reads `prodRows` and
          // section (2) reads the oracle, and each has its own `judgeRow` call
          // site. With the manifest ABSENT above, section (2) never runs — so
          // this second reading, with a VALID oracle, is what keeps the
          // manifest-side wrap from being an uncontrolled edit. Two refusals,
          // one per side, each naming its own row.
          JSON.stringify(
            (await driftRun(prod.data, driftFixturePath("manifest.json"), quiet, undefined, absent)).defects
              .filter((x) => x.kind === "measure-fail")
              .map((x) => String(x.subject))
              .sort(),
          ) === JSON.stringify(["manifest:match_engine_cron", "prod:match_engine_cron"]),
          `and with a VALID oracle BOTH hygiene loops refuse their own row and nothing else (got ${JSON.stringify(
            (await driftRun(prod.data, driftFixturePath("manifest.json"), quiet, undefined, absent)).defects
              .filter((x) => x.kind === "measure-fail")
              .map((x) => String(x.subject))
              .sort(),
          )})`,
        ) &&
        pass;
    }
  }

  // -------------------------------------------------------------------------
  scenario("CR-R1-02: a row nobody could JUDGE withholds its command text, exactly as a DIRTY row does");
  // -------------------------------------------------------------------------
  {
    // ⛔ "COULD NOT BE JUDGED" IS NOT "PASSED HYGIENE", AND THE DIFFERENCE IS
    // PUBLISHED. `compareManifest` used to read `(map.get(name) || []).length >
    // 0`; a row the F3 wrapper refused is ABSENT from the map, so `|| []` made
    // that `false` and the text-withholding branch printed a unified diff of
    // BOTH sides' command text — into the runner log `prod-prober.yml` `cat`s
    // into a PUBLIC Actions log, which the step summary and the auto-filed
    // issue copy verbatim (D-03). `makeScrubber` redacts each arm's
    // `requiredEnv` VALUES and knows nothing about an inline key.
    //
    // ⛔ THE FIXTURE NEEDS NO OPERATOR MISTAKE. Its unjudgeable row is
    // unjudgeable because of its OWN TEXT: `codeSpans` refuses dollar nesting
    // deeper than `MAX_DOLLAR_DEPTH`, for ANY jobname. The F3 scenario above
    // cannot see any of this — it passes `quiet` as the log sink and never
    // inspects `lines`.
    const prod = loadFixture("cron-drift", "prod-unjudgeable-drift.json");
    if (!prod.ok) {
      pass = expect(false, prod.reason) && pass;
    } else {
      const UNJUDGED = "match_engine_cron";
      const CLEAN_BUT_DIFFERING = "audit_log_cold_purge";
      // The key as the fixture spells it — two short `||` operands, never one
      // credential-shaped string in a public repo (Q3).
      const KEY_PARTS = ["FAKE-abcdef0123", "456789abcdef0123456789"];
      // ⛔ AN ABSENT FUNCTIONS SNAPSHOT IS WHAT MAKES A ROW UNJUDGED HERE, and
      // `vault-absent` is scoped to `match_engine_cron` alone, so exactly ONE
      // row is refused while the others are judged normally. (The dollar-depth
      // refusal no longer produces this state: WR-R1-03 made it ADDITIVE, so
      // such a row is now JUDGED and merely dirty — which withholds through the
      // other half of the predicate and would not exercise this one.)
      const absent = join(FIXTURE_ROOT, "cron-drift", "functions-this-directory-does-not-exist");
      const lines = [];
      const r = await driftRun(prod.data, driftFixturePath("manifest.json"), (s) => lines.push(String(s)), undefined, absent);
      const log = lines.join("\n");
      pass =
        expect(!existsSync(absent), `PRECONDITION: ${absent} really is absent`) &&
        expect(
          (() => {
            try {
              CRON_DRIFT_MOD.hygieneViolations(UNJUDGED, prod.data.find((x) => x.jobname === UNJUDGED).command, {
                functionsDir: absent,
              });
              return false;
            } catch {
              return true;
            }
          })(),
          `PRECONDITION: the ${UNJUDGED} row really is UNJUDGEABLE against that snapshot — hygieneViolations throws, so the row carries a judged:false verdict`,
        ) &&
        expect(
          CRON_DRIFT_MOD.hygieneViolations(UNJUDGED, prod.data.find((x) => x.jobname === UNJUDGED).command).length === 0,
          `PRECONDITION: and it trips NO rule against the REAL snapshot — so the withholding below is driven by "nobody judged it", never by "it is dirty" (got ${CRON_DRIFT_MOD.hygieneViolations(UNJUDGED, prod.data.find((x) => x.jobname === UNJUDGED).command).join(" ") || "clean"})`,
        ) &&
        expect(
          r.defects.some((x) => x.kind === "cron-drift" && String(x.subject) === UNJUDGED),
          `PRECONDITION: that same row really DRIFTS, so the withholding branch is reached at all (got ${r.defects.map((x) => `${x.kind}:${x.subject}`).join(", ") || "no defects"})`,
        ) &&
        expect(
          KEY_PARTS.every((p) => log.includes(p) === false),
          `the credential is NOWHERE in the log — neither operand of the fixture's split key (${KEY_PARTS.filter((p) => log.includes(p)).join(", ") || "neither present"})`,
        ) &&
        expect(
          log.includes(`command text withheld:`) && log.includes("could not be judged"),
          `and the withholding SAYS WHY, in the words that send an operator to the right place (withheld line: ${log.includes("command text withheld:")}, reason given: ${log.includes("could not be judged")})`,
        ) &&
        expect(
          // ⭐ THE CALIBRATION IS IN THE SAME RUN, which is stronger than a
          // second run: the OTHER differing row WAS judged and IS clean, so its
          // two-sided diff IS printed. "No diff line" would be a constant; "no
          // diff line for THIS row while the other row has one" is a reading.
          lines.some((l) => l.startsWith("- ")) && lines.some((l) => l.startsWith("+ ")),
          `CALIBRATION: the SAME run prints the two-sided diff for ${CLEAN_BUT_DIFFERING}, which WAS judged and is clean (${lines.filter((l) => /^[+-] /.test(l)).length} diff line(s))`,
        ) &&
        expect(
          // ⛔ IN-R1-01, AND IT IS ASSERTED ON PHYSICAL LINES BECAUSE THAT IS
          // WHAT A READER SEES. `ws-collapse-v2` PRESERVES line breaks, so a
          // multi-line command reaches the log as ONE array entry carrying
          // embedded newlines — and the `-`/`+` used to mark only its FIRST
          // physical line, leaving a reader unable to tell where the manifest
          // text ended and PROD's began. Counting ARRAY ENTRIES cannot see
          // that, which is exactly why nothing did. The fixture's clean-but-
          // differing row is multi-line ON PURPOSE; the precondition below
          // makes that a measurement rather than a hope.
          (() => {
            const diff = lines.filter((l) => /^[+-] /.test(l));
            const physical = diff.flatMap((l) => l.split("\n"));
            return physical.length > diff.length && physical.every((l) => /^[+-] /.test(l));
          })(),
          `and EVERY PHYSICAL LINE of that diff carries its marker — ${lines
            .filter((l) => /^[+-] /.test(l))
            .flatMap((l) => l.split("\n"))
            .filter((l) => !/^[+-] /.test(l))
            .map((l) => JSON.stringify(l))
            .join(" ") || "none unmarked"} (physical ${lines
            .filter((l) => /^[+-] /.test(l))
            .flatMap((l) => l.split("\n")).length} vs ${lines.filter((l) => /^[+-] /.test(l)).length} entries — equal would mean the fixture is single-line and this assertion is inert)`,
        ) &&
        expect(
          lines.every((l) => !/^[+-] /.test(l) || !l.includes("match_engine_cron_tick")),
          `and NO diff line carries the UNJUDGED row's text (${lines.filter((l) => /^[+-] /.test(l) && l.includes("match_engine_cron_tick")).length} leaked)`,
        ) &&
        expect(r.exitCode === 1, `the run still exits 1 — withholding is not passing (got ${r.exitCode})`) &&
        pass;
    }
  }

  // -------------------------------------------------------------------------
  scenario("the COMMITTED cron manifest passes every hygiene rule — zero violations on all rows (the false-positive budget)");
  // -------------------------------------------------------------------------
  {
    // ⛔ THIS IS THE ORACLE'S OWN TEXT, NOT A FIXTURE. It is asserted in the
    // same wave the derived-length rules land, because a rule that fires on
    // real committed configuration turns the hourly prober into noise, and
    // alert fatigue is how a true positive gets ignored.
    //
    // ⚠️ THE MARGIN HERE IS ONE CHARACTER WIDE. Measured token census of the
    // committed commands: `retention_notification_dispatches:` is 34 characters
    // and `reconcile_dropped_enqueue_sweep:` is exactly 32 — both at or over
    // `HEADERS_LITERAL_MAX`, and clean only because they sit outside a header
    // region. Whoever renames a cron job, or moves one of those strings into a
    // header, is touching this scenario.
    //
    // ⛔ IF THIS GOES RED, NARROW THE RULE. Never edit the manifest to fit.
    if (!existsSync(CRON_DRIFT_MOD.MANIFEST_PATH)) {
      pass =
        expect(
          false,
          `the committed cron manifest is MISSING at ${CRON_DRIFT_MOD.MANIFEST_PATH} — a missing oracle is a FAIL, never a skip`,
        ) && pass;
    } else {
      let manifest = null;
      let readError = null;
      try {
        manifest = JSON.parse(readFileSync(CRON_DRIFT_MOD.MANIFEST_PATH, "utf8"));
      } catch (err) {
        readError = err.message;
      }
      const jobs = manifest && Array.isArray(manifest.jobs) ? manifest.jobs : [];
      let judged = 0;
      const flagged = [];
      for (const row of jobs) {
        if (typeof row.command !== "string") continue; // a withheld row has no text to judge
        judged += 1;
        const v = CRON_DRIFT_MOD.hygieneViolations(row.jobname, row.command);
        if (v.length > 0) flagged.push(`${row.jobname}: ${v.map((x) => x.slice(0, x.indexOf("]") + 1)).join(" ")}`);
      }

      // ⛔ THE ANTI-VACUITY ARM (164.8.5-REVIEW WR-04, closed 2026-09-11).
      // `judged >= 10` and `flagged.length === 0` are BOTH satisfied by a
      // `hygieneViolations` that returns `[]` for everything — which is the one
      // way this scenario could be catastrophically wrong while reading green,
      // and it is the shape of the very defect the rules exist to prevent. The
      // previous pass ran a 13-of-14 probe BY HAND and never committed it as a
      // control; a measurement nobody committed is a measurement that will not
      // be taken again.
      //
      // ⭐ THE INJECTION IS THE SAME FUNCTION ON THE SAME CORPUS, so it proves
      // the RULES are live on THESE ROWS rather than that some rule fires
      // somewhere. Each committed command is re-judged with a credential
      // appended; every one of them must flip. Row-by-row and not "at least
      // one": a rule set that woke up for a single row would otherwise pass.
      const INJECT_KEY = `FAKE-${"0123456789"}-${"0123456789"}-${"0123456789ab"}`;
      const inertRows = [];
      for (const row of jobs) {
        if (typeof row.command !== "string") continue;
        const spiked = `${row.command}\n  PERFORM net.http_post(url := 'https://x.invalid/a', headers := jsonb_build_object('X-Service-Key', '${INJECT_KEY}'));`;
        let v = [];
        try {
          v = CRON_DRIFT_MOD.hygieneViolations(row.jobname, spiked);
        } catch {
          // A row this module refuses to lex is not an inert one — the refusal
          // is itself a verdict, and `command-unjudgeable` reports it.
          continue;
        }
        if (v.length === 0) inertRows.push(row.jobname);
      }

      pass =
        expect(readError === null, `the committed manifest parses (${readError || "ok"})`) &&
        expect(
          judged >= 10,
          `at least ten committed commands were judged — a manifest with fewer rows than that is not the oracle this scenario means (got ${judged})`,
        ) &&
        expect(
          flagged.length === 0,
          `and NONE of them trips a hygiene rule (${flagged.join(" | ") || `all ${judged} clean`})`,
        ) &&
        expect(
          inertRows.length === 0,
          `ANTI-VACUITY: and the rules are LIVE on every one of those same rows — splicing a credential into each committed command makes each of them fire (${inertRows.join(", ") || `all ${judged} flipped`}). Without this, "zero violations" is equally the reading of a rule set that judges nothing at all.`,
        ) &&
        pass;
    }
  }

  // -------------------------------------------------------------------------
  scenario("a sha-only manifest row still detects drift, and its text is never printed");
  // -------------------------------------------------------------------------
  {
    const ok = loadFixture("cron-drift", "prod-ok.json");
    const moved = loadFixture("cron-drift", "prod-schedule-moved.json");
    if (!ok.ok || !moved.ok) {
      pass = expect(false, ok.ok ? moved.reason : ok.reason) && pass;
    } else {
      const shaOnly = driftFixturePath("manifest-sha-only.json");
      const rGreen = await driftRun(ok.data, shaOnly, quiet);

      const lines = [];
      const rRed = await driftRun(moved.data, shaOnly, (x) => lines.push(x));
      const d = rRed.defects.find((x) => x.kind === "cron-drift") || {};

      // CONTROL: the SAME comparison with a FULL manifest row DOES print the
      // diff. Without it, "no diff line" would also be satisfied by an arm that
      // never diffs anything.
      const changedCommand = clone(ok.data).map((r) =>
        r.jobname === "match_engine_cron"
          ? { ...r, command: r.command.replace("/api/match/cron-recompute", "/api/match/cron-recompute-v2") }
          : r,
      );
      const controlLines = [];
      const rControl = await driftRun(changedCommand, driftFixturePath("manifest.json"), (x) => controlLines.push(x));

      const isDiffLine = (l) => /^[+-] /.test(l);
      pass =
        expect(rGreen.exitCode === 0, `a sha-only row that MATCHES exits 0 (got ${rGreen.exitCode}; defects ${JSON.stringify(rGreen.defects)})`) &&
        expect(rRed.defects.length === 1 && d.kind === "cron-drift", `a sha-only row that DIFFERS reports exactly one cron-drift (got ${rRed.defects.map((x) => x.kind).join(", ")})`) &&
        expect(
          String(d.detail).includes("command text withheld: manifest row is sha-only"),
          "and SAYS why no text is shown",
        ) &&
        expect(
          String(d.detail).includes("fixture: reviewer withheld the jobid-1 body"),
          "naming the reviewer's own withheld_reason",
        ) &&
        expect(lines.every((l) => isDiffLine(l) === false), `no diff line was printed for the withheld row (${lines.filter(isDiffLine).join(" | ") || "none"})`) &&
        expect(
          rControl.defects.filter((x) => x.kind === "cron-drift").length === 1,
          `CONTROL: a FULL manifest row with a changed command is drift (got ${rControl.defects.map((x) => x.kind).join(", ")})`,
        ) &&
        expect(
          controlLines.filter(isDiffLine).length === 2,
          `CONTROL: and it DOES print the two-line unified diff (got ${controlLines.filter(isDiffLine).length}) — so "no diff line" above is a real absence, not an arm that never diffs`,
        ) &&
        pass;
    }
  }

  // -------------------------------------------------------------------------
  scenario("captureManifest REFUSES a configuration that fails hygiene, and writes nothing");
  // -------------------------------------------------------------------------
  {
    const prod = loadFixture("cron-drift", "prod-inline-key.json");
    if (!prod.ok) {
      pass = expect(false, prod.reason) && pass;
    } else {
      const dir = mkdtempSync(join(tmpdir(), "prod-prober-capture-"));
      const outPath = join(dir, "cron-manifest.json");
      const lines = [];
      try {
        const code = await captureManifest({
          seams: createSeams({ sqlRunner: fixtureSql({ cronJobRows: prod.data }), clock: () => new Date("2026-09-05T12:00:00Z") }),
          outPath,
          log: (x) => lines.push(x),
        });
        pass =
          expect(code === 1, `the capture returns 1 (got ${code})`) &&
          expect(existsSync(outPath) === false, "and the out path DOES NOT EXIST afterwards — the oracle can never be captured into a non-achievable state") &&
          expect(lines.some((l) => l.startsWith("REFUSED:")), "the refusal is explicit") &&
          expect(lines.some((l) => l.includes("match_engine_cron: [x-service-key-literal]")), "naming the job and the rule ids") &&
          expect(lines.every((l) => l.includes("FAKE-inline-key") === false), "and never the offending text") &&
          pass;
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  }

  // -------------------------------------------------------------------------
  scenario("a MALFORMED cron.job record is a measure-fail naming the count, never a continue (WR-05)");
  // -------------------------------------------------------------------------
  {
    // ⛔ The fixture carries ONE literal 0x1E — the arm's own record separator —
    // inside jobid 1's body literal, so psql's answer splits that row in two.
    // The parser used to `continue` past the short tail, which removed a PROD
    // row from every judgement this arm makes while the run still read green.
    //
    // ⚠️ THE READING MOVED WHEN `total` BECAME THE LAST COLUMN (CR-R1-03), and
    // it moved in the direction of catching MORE. The head fragment now loses
    // the trailing count field, so BOTH halves of the split are unreadable
    // (widths 7 and 2, where 8 are required) instead of the head passing as a
    // full-width row with a silently truncated command — and the out-of-band
    // count then disagrees as well. Two independent measure-fails, and the
    // counts below are asserted rather than restated.
    const prod = loadFixture("cron-drift", "prod-malformed-record.json");
    if (!prod.ok) {
      pass = expect(false, prod.reason) && pass;
    } else {
      const r = await driftRun(prod.data, driftFixturePath("manifest.json"), quiet);
      const mf = r.defects.filter((x) => x.kind === "measure-fail");
      const widthMf = mf.filter((x) => String(x.detail).includes("could not be parsed"));
      const countMf = mf.filter((x) => String(x.detail).includes("but this reading yielded"));
      const details = mf.map((x) => String(x.detail)).join(" ");
      pass =
        expect(r.exitCode === 1, `an unreadable record exits 1, never 0 (got ${r.exitCode})`) &&
        expect(
          mf.length === 2,
          `TWO measure-fails, one per independent guard — the width of the fragments and the out-of-band row count (got ${mf.length}: ${mf.map((x) => String(x.detail).slice(0, 40)).join(" | ")})`,
        ) &&
        expect(mf.every((x) => String(x.subject) === "cron.job"), `both on subject cron.job (got ${mf.map((x) => x.subject).join(", ")})`) &&
        expect(
          widthMf.length === 1 && String(widthMf[0].detail).includes("2 of 4 record(s)"),
          `NAMING THE COUNT — two records were read and two were not (detail: ${String((widthMf[0] || {}).detail || "none").slice(0, 90)}…)`,
        ) &&
        expect(
          widthMf.length === 1 && String(widthMf[0].detail).includes("field counts: 7, 2"),
          `and NAMING BOTH FRAGMENT WIDTHS — 7 for the head that lost its count column, 2 for the tail (detail: ${String((widthMf[0] || {}).detail || "none").slice(0, 90)}…)`,
        ) &&
        expect(
          countMf.length === 1 && String(countMf[0].detail).includes("reported 3 cron.job row(s)"),
          `and the DATABASE's own count is reported against the reading — 3 rows, 4 records (detail: ${String((countMf[0] || {}).detail || "none").slice(0, 90)}…)`,
        ) &&
        expect(
          details.includes("{}") === false,
          "and the record TEXT is never quoted — an unreadable record is exactly the place a credential could be hiding",
        ) &&
        pass;
      // ⚠️ The drift side is deliberately NOT asserted: the truncated head
      // legitimately no longer matches its sha, and that IS drift by every
      // definition this arm has.
    }
  }

  // -------------------------------------------------------------------------
  scenario("CR-02: a record with MORE than seven fields is a measure-fail too, never a SILENTLY TRUNCATED command");
  // -------------------------------------------------------------------------
  {
    // ⛔ THE EXACT MIRROR OF WR-05, AND STRICTLY WORSE. The guard was
    // `f.length < 7`, so a record with EIGHT fields sailed through: `command`
    // was taken as `f[6]` — the text up to the stray separator — and everything
    // after it was DISCARDED with `malformed: []`, i.e. with the parser
    // claiming it read the row.
    //
    // ⛔ THE FIXTURE PUTS THE CREDENTIAL AFTER THE SEPARATOR ON PURPOSE.
    // MEASURED on this fixture's row: the FULL command reports
    // `[x-service-key-literal, long-literal-in-headers]`; the TRUNCATED head
    // reports `[]`. Under `< 7` the arm therefore read GREEN on a row carrying
    // an inline service key — a silent pass, not a downgrade.
    //
    // Seven is the column count of `CRON_JOB_SQL`. Anything else is a record
    // this parser did not read, in EITHER direction.
    const prod = loadFixture("cron-drift", "prod-wide-record.json");
    if (!prod.ok) {
      pass = expect(false, prod.reason) && pass;
    } else {
      const WIDE = "retention_compute_jobs_done";
      const wideRow = prod.data.find((r) => r.jobname === WIDE) || {};
      const halves = String(wideRow.command || "").split(CRON_DRIFT_MOD.CRON_JOB_SEPARATORS.fieldSep);
      const headIds = CRON_DRIFT_MOD.hygieneViolations(WIDE, halves[0] || "").map((x) => x.slice(1, x.indexOf("]")));
      const wholeIds = CRON_DRIFT_MOD.hygieneViolations(WIDE, halves.join("")).map((x) => x.slice(1, x.indexOf("]")));
      const r = await driftRun(prod.data, driftFixturePath("manifest.json"), quiet);
      const mf = r.defects.filter((x) => x.kind === "measure-fail");
      const detail = String((mf[0] || {}).detail || "");
      pass =
        expect(
          halves.length === 2,
          `PRECONDITION: the fixture row really carries ONE literal field separator, so psql renders it as eight fields (${halves.length - 1} found)`,
        ) &&
        expect(
          headIds.length === 0 && wholeIds.length > 0,
          `PRECONDITION: the credential is hidden AFTER the separator — the truncated head is CLEAN (${headIds.join(", ") || "no rule"}) while the whole command is not (${wholeIds.join(", ") || "NO RULE — the fixture proves nothing"})`,
        ) &&
        expect(r.exitCode === 1, `an over-wide record exits 1, never 0 (got ${r.exitCode})`) &&
        expect(mf.length === 1, `exactly one measure-fail (got ${r.defects.map((x) => `${x.kind}:${x.subject}`).join(", ") || "no defects at all"})`) &&
        expect(String((mf[0] || {}).subject) === "cron.job", `on subject cron.job (got ${(mf[0] || {}).subject})`) &&
        expect(
          detail.includes("1 of 3 record(s)") &&
            detail.includes(`field counts: ${CRON_DRIFT_MOD.CRON_JOB_COLUMNS.length + 1}`),
          `NAMING THE COUNT AND THE WIDTH — two rows were read and a third record was ONE FIELD TOO WIDE (detail: ${detail.slice(0, 120)}…)`,
        ) &&
        expect(
          detail.includes("X-Service-Key") === false && detail.includes("FAKE") === false,
          "and the record TEXT is never quoted — an unreadable record is exactly the place a credential could be hiding, and this one is",
        ) &&
        pass;
    }
  }

  // -------------------------------------------------------------------------
  scenario("captureManifest REFUSES a MALFORMED cron.job record (exit 3), and writes nothing");
  // -------------------------------------------------------------------------
  {
    // The capture path is the SECOND caller of the parser, and it needs its own
    // refusal: an oracle captured from a reading with a hole in it records the
    // hole as the standard. Exit 3, not 1 — hygiene never ran, so this refusal
    // must stay distinguishable from a hygiene refusal by exit code alone.
    const prod = loadFixture("cron-drift", "prod-malformed-record.json");
    if (!prod.ok) {
      pass = expect(false, prod.reason) && pass;
    } else {
      const dir = mkdtempSync(join(tmpdir(), "prod-prober-capture-"));
      const outPath = join(dir, "cron-manifest.json");
      const lines = [];
      try {
        const code = await captureManifest({
          seams: createSeams({ sqlRunner: fixtureSql({ cronJobRows: prod.data }), clock: () => new Date("2026-09-05T12:00:00Z") }),
          outPath,
          log: (x) => lines.push(x),
        });
        pass =
          expect(code === 3, `an unreadable record returns 3, not the hygiene refusal's 1 (got ${code})`) &&
          expect(existsSync(outPath) === false, "and the out path DOES NOT EXIST afterwards — a reading with a hole in it can never become the oracle") &&
          expect(
            // The count is DERIVED from the same parser the capture path calls,
            // so this assertion cannot drift out of step with the fixture the
            // way a hand-typed `1 ` did when `total` became the last column.
            lines.some(
              (l) =>
                l.startsWith("REFUSED:") &&
                l.includes(`${CRON_DRIFT_MOD.parseCronJobRows(fixtureSql({ cronJobRows: prod.data })(CRON_DRIFT_MOD.CRON_JOB_SQL, CRON_DRIFT_MOD.CRON_JOB_SEPARATORS).stdout).malformed.length} cron.job record(s) could not be parsed`),
            ),
            `the refusal is explicit and names how many records it could not read (${lines.join(" | ") || "no lines"})`,
          ) &&
          expect(lines.every((l) => l.includes("{}") === false), "and never echoes the record text") &&
          pass;
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  }

  // -------------------------------------------------------------------------
  scenario("captureManifest writes a schema-1 manifest whose shas match the committed fixture");
  // -------------------------------------------------------------------------
  {
    const prod = loadFixture("cron-drift", "prod-ok.json");
    const man = loadFixture("cron-drift", "manifest.json");
    if (!prod.ok || !man.ok) {
      pass = expect(false, prod.ok ? man.reason : prod.reason) && pass;
    } else {
      const dir = mkdtempSync(join(tmpdir(), "prod-prober-capture-"));
      const outPath = join(dir, "cron-manifest.json");
      const lines = [];
      try {
        const code = await captureManifest({
          seams: createSeams({ sqlRunner: fixtureSql({ cronJobRows: prod.data }), clock: () => new Date("2026-09-05T12:00:00Z") }),
          outPath,
          log: (x) => lines.push(x),
        });
        const written = existsSync(outPath) ? JSON.parse(readFileSync(outPath, "utf8")) : null;
        // Sorted PAIRS, not objects: the capture sorts by jobname and the
        // committed fixture does not, so comparing key ORDER would fail on a
        // difference that is not a difference.
        const shaPairs = (jobs) => JSON.stringify(jobs.map((j) => [j.jobname, j.command_sha256]).sort());
        const wantShas = shaPairs(man.data.jobs);
        const gotShas = written ? shaPairs(written.jobs) : "[]";
        pass =
          expect(code === 0, `a clean configuration captures with 0 (got ${code}; log ${lines.join(" | ")})`) &&
          expect(written !== null, "the file was written") &&
          // ⛔ DERIVED FROM THE ARM'S OWN CONSTANTS, NEVER RE-TYPED. Both
          // values were hand-typed literals until 164.8.5-REVIEW CR-01 bumped
          // `NORMALIZATION` to `ws-collapse-v2`: the assertion then failed for
          // being STALE rather than for anything the capture path did, which is
          // a control that measures its own transcription.
          expect(
            (written || {}).schema_version === CRON_DRIFT_MOD.MANIFEST_SCHEMA_VERSION &&
              (written || {}).normalization === CRON_DRIFT_MOD.NORMALIZATION,
            `schema ${CRON_DRIFT_MOD.MANIFEST_SCHEMA_VERSION} / ${CRON_DRIFT_MOD.NORMALIZATION} (got ${(written || {}).schema_version} / ${(written || {}).normalization})`,
          ) &&
          expect((written || {}).database_marker === FIXTURE_DB_MARKER, `the database marker is recorded (got ${(written || {}).database_marker})`) &&
          expect((written || {}).captured_at === "2026-09-05T12:00:00.000Z", `captured_at comes from the INJECTED clock (got ${(written || {}).captured_at})`) &&
          expect(((written || {}).jobs || []).length === 3, `three jobs (got ${((written || {}).jobs || []).length})`) &&
          expect(
            gotShas === wantShas,
            `and every sha equals the committed fixture's — the capture and the comparison compute the SAME hash, or the oracle could never match itself (got ${gotShas})`,
          ) &&
          expect(
            ((written || {}).jobs || []).map((j) => j.jobname).join(",") === "audit_log_cold_purge,match_engine_cron,retention_compute_jobs_done",
            "sorted by jobname, so two captures of the same state are byte-identical",
          ) &&
          pass;
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  }

  // -------------------------------------------------------------------------
  scenario("CR-01: capture STORES the line breaks, so a `--`-commented multi-line command stays JUDGEABLE and hashes apart from its folded no-op twin");
  // -------------------------------------------------------------------------
  {
    // ⛔ THE DEFECT SITE IS THE CAPTURE, NOT THE SCAN. `hygieneViolations` is
    // handed PROD's RAW `cron.job.command`, which still has its newlines — so
    // section (0) was never blind. What was blind is the MANIFEST side:
    // `captureManifest` STORES `normalizeCommand(command)`, and under
    // `ws-collapse-v1` that folded a multi-line command onto ONE line, where a
    // leading `--` swallows the body. MEASURED on the real committed oracle:
    // `retention_compute_jobs_orphaned_running` is 1791 characters with ZERO
    // newlines, opens with `--`, and `scanSql` masks 100% of it to spaces.
    //
    // ⛔ AND THE SHA HALF, WHICH IS WORSE THAN A BLIND ROW. Under `v1` the
    // working program and its folded all-comment twin hashed IDENTICALLY, so
    // `compareManifest` said `0 differing` between a live reaper and a no-op —
    // and `REMEDIES["cron-drift"]`'s "re-schedule PROD from the manifest" would
    // have disabled the orphaned-`compute_jobs` reaper in production.
    //
    // The `folded` string below is the v1 OUTPUT, spelled out, so the control
    // is a measurement of the old behaviour rather than a re-run of it.
    const prod = loadFixture("cron-drift", "prod-multiline-comment.json");
    if (!prod.ok) {
      pass = expect(false, prod.reason) && pass;
    } else {
      const JOB = "retention_compute_jobs_orphaned_running";
      const source = (prod.data.find((r) => r.jobname === JOB) || {}).command || "";
      const folded = source.replace(/\s+/g, " ").trim(); // exactly what ws-collapse-v1 produced
      // A low-entropy fake, assembled from short operands so nothing
      // credential-shaped is ever typed whole into a public repository.
      const TOKEN = `FAKE${"-0123456789"}${"-0123456789"}${"-0123456789ab"}`;
      const probe = (cmd) =>
        CRON_DRIFT_MOD.hygieneViolations("probe_job", `${cmd} SELECT set_config('p', '${TOKEN}', false);`).map((x) =>
          x.slice(1, x.indexOf("]")),
        );
      // The MASK-READING probe. `long-token-anywhere` reads literals and
      // comment bodies and so survives the fold; the header rules anchor on
      // STRUCTURE and cannot survive a command masked entirely to spaces. That
      // asymmetry is what the control below measures.
      const headerProbe = (cmd) =>
        CRON_DRIFT_MOD.hygieneViolations(
          "probe_job",
          `${cmd} PERFORM net.http_post(url := 'https://x.invalid/a', headers := jsonb_build_object('X-Service-Key', '${TOKEN}'));`,
        ).map((x) => x.slice(1, x.indexOf("]")));
      const executable = (cmd) => CRON_DRIFT_MOD.codeSpans(cmd)[0].masked.trim().length;
      const dir = mkdtempSync(join(tmpdir(), "prod-prober-capture-"));
      const outPath = join(dir, "cron-manifest.json");
      const lines = [];
      try {
        const code = await captureManifest({
          seams: createSeams({ sqlRunner: fixtureSql({ cronJobRows: prod.data }), clock: () => new Date("2026-09-05T12:00:00Z") }),
          outPath,
          log: (x) => lines.push(x),
        });
        const written = existsSync(outPath) ? JSON.parse(readFileSync(outPath, "utf8")) : null;
        const stored = ((written || { jobs: [] }).jobs.find((j) => j.jobname === JOB) || {}).command;
        pass =
          expect(
            source.includes("\n") && source.startsWith("--"),
            `PRECONDITION: the fixture row really is multi-line and really opens with a \`--\` comment (${source.split("\n").length} line(s))`,
          ) &&
          expect(code === 0, `the capture succeeds (got ${code}; log ${lines.join(" | ")})`) &&
          expect(
            typeof stored === "string" && stored.includes("\n"),
            `the STORED command still carries its line break — under v1 it did not, and that single fold is the whole defect (stored ${typeof stored === "string" ? `${stored.split("\n").length} line(s)` : "NOTHING"})`,
          ) &&
          expect(
            executable(String(stored)) > 0,
            `and the stored text still lexes to EXECUTABLE code rather than to an empty command (${executable(String(stored))} non-space masked character(s))`,
          ) &&
          expect(
            probe(String(stored)).includes("long-token-anywhere"),
            `so a credential spliced into the STORED text is still CAUGHT (${probe(String(stored)).join(", ") || "NOTHING FIRED"})`,
          ) &&
          expect(
            executable(folded) === 0,
            `CONTROL, MEASURED NOT ARGUED: the v1-folded twin masks to ZERO executable characters (${executable(folded)}) — that is the 1-of-14 blind row the review found`,
          ) &&
          expect(
            // ⛔ NARROWED 2026-09-11, AND THE NARROWING IS THE POINT
            // (164.8.5-REVIEW-R1 WR-R1-01). This used to assert
            // `probe(folded).length === 0` — "the folded twin catches NOTHING".
            // That is no longer true and the change is an IMPROVEMENT:
            // `long-token-anywhere` now reads COMMENT BODIES as well as
            // literals, so a key folded into a comment IS named. Asserting the
            // old blindness would have pinned a defect in place.
            //
            // What the fold still destroys is every MASK-READING rule, and that
            // is what this control now measures by NAME. The header rules
            // anchor on structure, and structure is exactly what a command
            // masked 100% to spaces no longer has. Same splice, both sides.
            headerProbe(String(stored)).includes("x-service-key-literal") &&
              headerProbe(folded).includes("x-service-key-literal") === false,
            `CONTROL: the same header splice fires the MASK-READING rules on the stored text (${headerProbe(String(stored)).join(", ") || "NOTHING"}) and NOT on the v1-folded twin (${headerProbe(folded).join(", ") || "nothing"}) — the fold costs every rule that needs executable structure, which is most of them`,
          ) &&
          expect(
            CRON_DRIFT_MOD.sha256Hex(CRON_DRIFT_MOD.normalizeCommand(source)) !==
              CRON_DRIFT_MOD.sha256Hex(CRON_DRIFT_MOD.normalizeCommand(folded)),
            "and the working command no longer HASHES THE SAME as its folded no-op twin — under v1 it did, so `compareManifest` reported `0 differing` between a live reaper and a command that does nothing",
          ) &&
          pass;
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  }

  // -------------------------------------------------------------------------
  scenario("IN-R1-02: captureManifest REFUSES a row it could not JUDGE, and by DECISION rather than by an uncaught throw");
  // -------------------------------------------------------------------------
  {
    // ⛔ THE EXIT CODE USED TO BE RIGHT BY ACCIDENT. `hygieneViolations` throws
    // on an absent functions snapshot, the loop was UNGUARDED, and the throw
    // unwound to `main`'s catch — which leaves `code` at its initialiser 3, the
    // value the docstring assigns to three OTHER refusals. Nothing was written
    // either way, so it was fail-safe; what it cost was the exit code's
    // meaning, and the exit code is the only thing a caller can read.
    //
    // ⭐ AND THE INVARIANT IS CR-R1-02's, ONE ARTEFACT OVER: an unjudged row is
    // not a clean one, and an ORACLE is exactly the thing that must not record
    // one as if it were.
    const prod = loadFixture("cron-drift", "prod-ok.json");
    if (!prod.ok) {
      pass = expect(false, prod.reason) && pass;
    } else {
      const absent = join(FIXTURE_ROOT, "cron-drift", "functions-this-directory-does-not-exist");
      const dir = mkdtempSync(join(tmpdir(), "prod-prober-capture-"));
      const outPath = join(dir, "cron-manifest.json");
      const lines = [];
      const controlLines = [];
      try {
        const code = await captureManifest({
          seams: createSeams({ sqlRunner: fixtureSql({ cronJobRows: prod.data }), clock: () => new Date("2026-09-05T12:00:00Z") }),
          outPath,
          log: (x) => lines.push(x),
          functionsDir: absent,
        });
        // CALIBRATION: the SAME rows with the REAL snapshot capture cleanly, so
        // the refusal is attributable to the missing directory and to nothing
        // else — and "exit 3" is a reading rather than this fixture's constant.
        const controlPath = join(dir, "control.json");
        const controlCode = await captureManifest({
          seams: createSeams({ sqlRunner: fixtureSql({ cronJobRows: prod.data }), clock: () => new Date("2026-09-05T12:00:00Z") }),
          outPath: controlPath,
          log: (x) => controlLines.push(x),
        });
        pass =
          expect(!existsSync(absent), `PRECONDITION: ${absent} really is absent`) &&
          expect(code === 3, `an unjudgeable row returns 3 — hygiene never RAN, so it is not the hygiene refusal's 1 (got ${code})`) &&
          expect(
            existsSync(outPath) === false,
            "and the out path DOES NOT EXIST — an oracle cannot record a row nobody judged as if it were clean",
          ) &&
          expect(
            lines.some((l) => l.startsWith("REFUSED:") && l.includes("could not be JUDGED")),
            `the refusal is a DECISION with its own sentence, not an unwound throw (${lines.join(" | ") || "NO LINES AT ALL — which is exactly what the uncaught throw produced"})`,
          ) &&
          expect(
            lines.some((l) => l.includes("functions snapshot directory")),
            `naming what could not be measured (${lines.join(" | ") || "nothing"})`,
          ) &&
          expect(
            controlCode === 0 && existsSync(controlPath),
            `CALIBRATION: the SAME rows against the REAL snapshot capture cleanly (got ${controlCode}; ${controlLines.join(" | ")})`,
          ) &&
          pass;
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  }

  // -------------------------------------------------------------------------
  scenario("WR-R2-04: an UNJUDGEABLE row refuses the capture with 3 and NO rotation remedy — the 1-vs-3 partition holds on BOTH sides");
  // -------------------------------------------------------------------------
  {
    // ⛔ `captureManifest` NEVER CALLED `splitHygiene` (164.8.5-REVIEW-R2
    // WR-R2-04). `compareManifest` has used it since it was written, precisely
    // because "reporting a parse failure under a rotation remedy would send an
    // operator to rotate a key on no evidence". The capture side tested
    // `v.length > 0` and put EVERYTHING in `dirty`. MEASURED 2026-09-11 on the
    // parent commit, a row whose `DO` nesting exceeds `MAX_DOLLAR_DEPTH`:
    //
    //   captureManifest exit code: 1
    //     REFUSED: 1 cron.job row(s) fail secret hygiene …
    //       match_engine_cron: [command-unjudgeable] [vault-absent]
    //     Rotate the exposed secret, re-schedule that job onto a
    //     vault.decrypted_secrets body, then capture again.
    //
    // Nothing was found. The lexer gave up. `run.mjs`'s own docstring above
    // says "⛔ 1 IS 'HYGIENE RAN AND FOUND SOMETHING'; 3 IS 'NOTHING WAS
    // MEASURED'. That partition is the whole information content of the exit
    // code" — and the code beneath it broke the partition for every
    // `UNJUDGEABLE_RULE_IDS` member.
    //
    // ⚠️ THE ROW ALSO TRIPS `vault-absent`, which IS a credential rule, and that
    // is the harder half: a row carrying BOTH must refuse as 3 (nothing was
    // measured about the unread spans) while still NAMING the credential rule
    // in its sentence. Asserted below in both directions.
    const prod = loadFixture("cron-drift", "prod-ok.json");
    const red = loadFixture("cron-drift", "hygiene-red.json");
    if (!prod.ok || !red.ok) {
      pass = expect(false, prod.ok ? red.reason : prod.reason) && pass;
    } else {
      const SUBJECT = "match_engine_cron";
      const unjudgeable = red.data.find((r) => r.rule === "command-unjudgeable");
      const leak = red.data.find((r) => r.rule === "x-service-key-literal");
      const rows = clone(prod.data);
      const target = rows.find((r) => r.jobname === SUBJECT);
      if (target && unjudgeable) target.command = unjudgeable.command;
      // The CONTROL rows: a genuine credential, which must still be a 1.
      const dirtyRows = clone(prod.data);
      const dirtyTarget = dirtyRows.find((r) => r.jobname === "audit_log_cold_purge");
      if (dirtyTarget && leak) dirtyTarget.command = leak.command;

      const dir = mkdtempSync(join(tmpdir(), "prod-prober-capture-"));
      const outPath = join(dir, "unjudgeable.json");
      const dirtyPath = join(dir, "dirty.json");
      const lines = [];
      const dirtyLines = [];
      try {
        const code = await captureManifest({
          seams: createSeams({ sqlRunner: fixtureSql({ cronJobRows: rows }), clock: () => new Date("2026-09-05T12:00:00Z") }),
          outPath,
          log: (x) => lines.push(String(x)),
        });
        const dirtyCode = await captureManifest({
          seams: createSeams({ sqlRunner: fixtureSql({ cronJobRows: dirtyRows }), clock: () => new Date("2026-09-05T12:00:00Z") }),
          outPath: dirtyPath,
          log: (x) => dirtyLines.push(String(x)),
        });
        const ids = unjudgeable
          ? CRON_DRIFT_MOD.hygieneViolations(SUBJECT, unjudgeable.command).map((x) => x.slice(1, x.indexOf("]")))
          : [];
        pass =
          expect(
            unjudgeable !== undefined && leak !== undefined && target !== undefined && dirtyTarget !== undefined,
            "PRECONDITION: hygiene-red.json carries a command-unjudgeable row and an x-service-key-literal row",
          ) &&
          expect(
            ids.includes("command-unjudgeable"),
            `PRECONDITION: that command really is unjudgeable under ${SUBJECT} (got [${ids.join(", ")}])`,
          ) &&
          expect(
            code === 3,
            `an UNJUDGEABLE row returns 3 — nothing was MEASURED, so it is not the hygiene refusal's 1 (got ${code}; ${lines.join(" | ")})`,
          ) &&
          expect(
            lines.some((l) => l.startsWith("REFUSED:") && l.includes("could not be JUDGED")),
            `under the refusal sentence, not the rotation one (${lines.join(" | ") || "nothing"})`,
          ) &&
          expect(
            lines.every((l) => !l.includes("Rotate")),
            `and the word "Rotate" appears NOWHERE — an operator is never sent to rotate a key on no evidence (${lines.filter((l) => l.includes("Rotate")).join(" | ") || "absent"})`,
          ) &&
          expect(
            lines.some((l) => l.includes("[command-unjudgeable]")),
            `naming the refusal id (${lines.join(" | ")})`,
          ) &&
          expect(
            ids.includes("vault-absent") === false || lines.some((l) => l.includes("[vault-absent]")),
            `and STILL naming any credential rule that fired beside it — the refusal is additive here too (${lines.join(" | ")})`,
          ) &&
          expect(existsSync(outPath) === false, "and nothing was written") &&
          // ⛔ THE CALIBRATION IS THE OTHER HALF OF THE PARTITION. Without it,
          // "returns 3" could be satisfied by a function that returns 3 for
          // everything, which is the shape the round-1 uncaught throw had.
          expect(
            dirtyCode === 1,
            `CALIBRATION: a row with a REAL credential and nothing unjudgeable still returns 1 (got ${dirtyCode}; ${dirtyLines.join(" | ")})`,
          ) &&
          expect(
            dirtyLines.some((l) => l.includes("Rotate the exposed secret")),
            "…under the rotation remedy, which is where that sentence belongs",
          ) &&
          expect(existsSync(dirtyPath) === false, "and nothing was written there either") &&
          pass;
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  }

  // -------------------------------------------------------------------------
  scenario("IN-R2-02: a jobid of `12abc` is REFUSED, not silently captured as 12");
  // -------------------------------------------------------------------------
  {
    // ⛔ `Number.parseInt("12abc", 10)` IS `12`. parseInt stops at the first
    // non-digit and `Number.isInteger(12)` is `true`, so the guard that says "a
    // jobid that is not an integer" let `12abc` through and the oracle recorded
    // `"jobid": 12` — a value nobody read, written as if it were the captured
    // truth. That is the same class as the NaN→null defect the guard was added
    // for (IN-R1-03), one spelling over. `/^\d+$/` closes it.
    const prod = loadFixture("cron-drift", "prod-ok.json");
    if (!prod.ok) {
      pass = expect(false, prod.reason) && pass;
    } else {
      const rows = clone(prod.data);
      rows[0].jobid = "12abc";
      const dir = mkdtempSync(join(tmpdir(), "prod-prober-capture-"));
      const outPath = join(dir, "bad-jobid.json");
      const controlPath = join(dir, "control.json");
      const lines = [];
      const controlLines = [];
      try {
        const code = await captureManifest({
          seams: createSeams({ sqlRunner: fixtureSql({ cronJobRows: rows }), clock: () => new Date("2026-09-05T12:00:00Z") }),
          outPath,
          log: (x) => lines.push(String(x)),
        });
        const controlCode = await captureManifest({
          seams: createSeams({ sqlRunner: fixtureSql({ cronJobRows: prod.data }), clock: () => new Date("2026-09-05T12:00:00Z") }),
          outPath: controlPath,
          log: (x) => controlLines.push(String(x)),
        });
        pass =
          expect(
            Number.isInteger(Number.parseInt("12abc", 10)),
            "PRECONDITION: the OLD guard really did accept it — parseInt('12abc') is 12 and Number.isInteger(12) is true",
          ) &&
          expect(code === 3, `the capture is REFUSED (got ${code}; ${lines.join(" | ")})`) &&
          expect(
            lines.some((l) => l.includes("jobid that is not an integer") && l.includes(rows[0].jobname)),
            `naming the row (${lines.join(" | ")})`,
          ) &&
          expect(existsSync(outPath) === false, "and nothing was written — an unread jobid is never serialised") &&
          expect(
            controlCode === 0 && existsSync(controlPath),
            `CALIBRATION: the SAME rows with their real integer jobids capture cleanly (got ${controlCode}; ${controlLines.join(" | ")})`,
          ) &&
          pass;
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  }

  // -------------------------------------------------------------------------
  scenario("GUARD AUDIT: an ABSENT functions snapshot refuses the row WITHOUT discarding the credential it already found");
  // -------------------------------------------------------------------------
  {
    // ⛔ THE FOURTH SUBSTITUTIVE GUARD, found by sweeping EVERY guard this phase
    // added rather than by a reported finding. `reachesVaultRead` throws when
    // `supabase/schema/functions/` is absent — which is RIGHT, a missing
    // snapshot is not the absence of a Vault read — but it threw from the LAST
    // statement before `return out`, so the throw DISCARDED every credential
    // already collected and both callers recorded a generic `measure-fail` in
    // its place.
    //
    // MEASURED 2026-09-11 with an inline 39-character X-Service-Key:
    //   REAL snapshot   -> ["x-service-key-literal","long-literal-in-headers","vault-absent"]
    //   ABSENT snapshot -> THROW (all three lost)
    //   CONTROL, same command under a NON-scoped jobname, absent snapshot
    //                   -> ["x-service-key-literal","long-literal-in-headers"]
    //
    // ⛔ AND THE VICTIM IS THE FLAGSHIP JOB — `vault-absent` is scoped to
    // `match_engine_cron`, jobid 1, the row whose inline service key IS the
    // measured outage this module exists for. A stale checkout was enough.
    //
    // ⭐ The row stays `judged: false`, which is the truth — one rule really
    // could not be applied, and it must withhold its text like any unjudged
    // row. What changed is that the throw CARRIES `out`.
    const prod = loadFixture("cron-drift", "prod-ok.json");
    const red = loadFixture("cron-drift", "hygiene-red.json");
    if (!prod.ok || !red.ok) {
      pass = expect(false, prod.ok ? red.reason : prod.reason) && pass;
    } else {
      const SUBJECT = "match_engine_cron";
      const leak = red.data.find((r) => r.rule === "x-service-key-literal");
      const rows = clone(prod.data);
      const target = rows.find((r) => r.jobname === SUBJECT);
      if (target && leak) target.command = leak.command;
      const absent = join(FIXTURE_ROOT, "cron-drift", "functions-this-directory-does-not-exist");
      const r = await driftRun(rows, driftFixturePath("manifest.json"), quiet, undefined, absent);
      const on = (kind) => r.defects.filter((x) => x.kind === kind && x.subject === `prod:${SUBJECT}`);
      pass =
        expect(!existsSync(absent), `PRECONDITION: ${absent} really is absent`) &&
        expect(
          leak !== undefined && target !== undefined,
          "PRECONDITION: the fixtures carry an x-service-key-literal row and match_engine_cron",
        ) &&
        expect(
          (() => {
            try {
              CRON_DRIFT_MOD.hygieneViolations(SUBJECT, target.command, { functionsDir: absent });
              return false;
            } catch {
              return true;
            }
          })(),
          "PRECONDITION: the row really IS refused against that snapshot — the judgement still throws, so the verdict stays judged:false",
        ) &&
        expect(
          on("measure-fail").length === 1 && String(on("measure-fail")[0].detail).includes("functions snapshot directory"),
          `the refusal is reported and names what could not be measured (got ${on("measure-fail").map((x) => String(x.detail).slice(0, 40)).join(" | ") || "NOTHING"})`,
        ) &&
        expect(
          on("cron-secret-in-command").length === 1,
          `and the CREDENTIAL is reported BESIDE it rather than instead of it (got ${on("cron-secret-in-command").length}: ${r.defects.map((x) => `${x.kind}:${x.subject}`).join(", ")})`,
        ) &&
        expect(
          on("cron-secret-in-command").length === 1 &&
            String(on("cron-secret-in-command")[0].detail).includes("[x-service-key-literal]") &&
            String(on("cron-secret-in-command")[0].detail).includes("DID run before the judgement was refused"),
          "naming the rule AND saying the finding survived a refusal, so nobody reads it as a full judgement",
        ) &&
        expect(
          on("cron-secret-in-command").length === 1 &&
            !String(on("cron-secret-in-command")[0].detail).includes("[vault-absent]"),
          "…and NOT claiming vault-absent, which is precisely the rule that could not be applied",
        ) &&
        expect(r.exitCode === 1, `the run exits 1 (got ${r.exitCode})`) &&
        pass;
    }
  }

  // -------------------------------------------------------------------------
  scenario("GUARD AUDIT: captureManifest prints the DIRTY rows even when another row is UNJUDGED");
  // -------------------------------------------------------------------------
  {
    // ⛔ THE SAME CLASS AT THE REPORT LEVEL. The `unjudged` branch `return 3`-ed
    // BEFORE the `dirty` block ran, so ONE row nobody could judge hid EVERY
    // credential found on every OTHER row. The exit code still partitions (3
    // beats 1 — "nothing was measured" is the stronger statement about this
    // reading) but no finding is withheld to make that partition.
    const prod = loadFixture("cron-drift", "prod-ok.json");
    const red = loadFixture("cron-drift", "hygiene-red.json");
    if (!prod.ok || !red.ok) {
      pass = expect(false, prod.ok ? red.reason : prod.reason) && pass;
    } else {
      const DIRTY_JOB = "audit_log_cold_purge";
      const UNJUDGED_JOB = "match_engine_cron";
      const leak = red.data.find((r) => r.rule === "x-service-key-literal");
      const rows = clone(prod.data);
      const dirtyRow = rows.find((r) => r.jobname === DIRTY_JOB);
      if (dirtyRow && leak) dirtyRow.command = leak.command;
      const absent = join(FIXTURE_ROOT, "cron-drift", "functions-this-directory-does-not-exist");
      const dir = mkdtempSync(join(tmpdir(), "prod-prober-capture-"));
      const outPath = join(dir, "both.json");
      const lines = [];
      try {
        const code = await captureManifest({
          seams: createSeams({ sqlRunner: fixtureSql({ cronJobRows: rows }), clock: () => new Date("2026-09-05T12:00:00Z") }),
          outPath,
          log: (x) => lines.push(String(x)),
          functionsDir: absent,
        });
        const text = lines.join("\n");
        pass =
          expect(dirtyRow !== undefined && leak !== undefined, `PRECONDITION: the fixtures carry ${DIRTY_JOB} and a leaky row`) &&
          expect(code === 3, `the stronger refusal still owns the exit code (got ${code})`) &&
          expect(
            text.includes("fail secret hygiene") && text.includes(DIRTY_JOB),
            `the DIRTY row is named anyway (${text.replace(/\n/g, " | ")})`,
          ) &&
          expect(
            text.includes("Rotate the exposed secret"),
            "…under its own rotation remedy, which for a genuinely dirty row is the right sentence",
          ) &&
          expect(
            text.includes("could not be JUDGED at all") && text.includes(UNJUDGED_JOB),
            `and the UNJUDGED row is named too (${text.replace(/\n/g, " | ")})`,
          ) &&
          expect(existsSync(outPath) === false, "and nothing was written") &&
          pass;
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  }

  // -------------------------------------------------------------------------
  scenario("captureManifest REFUSES when the database has no COMMENT ON DATABASE marker");
  // -------------------------------------------------------------------------
  {
    // ⛔ CLAUDE.md's standing rule made mechanical. `current_database()` is
    // `postgres` on PROD and on TEST, so a capture from an unlabelled database
    // is a file that cannot say where it came from.
    const prod = loadFixture("cron-drift", "prod-ok.json");
    if (!prod.ok) {
      pass = expect(false, prod.reason) && pass;
    } else {
      const dir = mkdtempSync(join(tmpdir(), "prod-prober-capture-"));
      const outPath = join(dir, "cron-manifest.json");
      const lines = [];
      try {
        const code = await captureManifest({
          seams: createSeams({
            sqlRunner: fixtureSql({ cronJobRows: prod.data, marker: null }),
            clock: () => new Date("2026-09-05T12:00:00Z"),
          }),
          outPath,
          log: (x) => lines.push(x),
        });
        pass =
          expect(code === 3, `a NULL marker returns 3 (got ${code})`) &&
          expect(existsSync(outPath) === false, "and nothing is written") &&
          expect(lines.some((l) => l.includes("COMMENT ON DATABASE")), "the refusal names the marker") &&
          pass;
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  }

  // -------------------------------------------------------------------------
  scenario("the repoint pre-flight ABORTS on a mismatched manifest (prod-schedule-moved.json: match_engine_cron's schedule) and writes nothing");
  // -------------------------------------------------------------------------
  {
    // ⛔ PLAN 04, CRITERION 3. `preflightCronRepoint` is the gate the Wave B
    // runbook session runs BEFORE the live `cron.schedule`; this scenario is
    // its own proof, driven through the fixture-injection seam every other
    // cron-drift scenario uses — never by inspecting the source.
    const manifestFixturePath = driftFixturePath("manifest.json");
    const cleanProd = loadFixture("cron-drift", "prod-ok.json");
    const movedProd = loadFixture("cron-drift", "prod-schedule-moved.json");
    if (!cleanProd.ok || !movedProd.ok) {
      pass = expect(false, cleanProd.ok ? movedProd.reason : cleanProd.reason) && pass;
    } else {
      const digest = () => CRON_DRIFT_MOD.sha256Hex(readFileSync(manifestFixturePath, "utf8"));
      const digestBefore = digest();

      // (1) MATCH: a live reading that agrees with the oracle returns 0 and
      // logs the marker.
      const matchLines = [];
      const matchCode = await preflightCronRepoint({
        seams: createSeams({ sqlRunner: fixtureSql({ cronJobRows: cleanProd.data }) }),
        manifestPath: manifestFixturePath,
        log: (x) => matchLines.push(String(x)),
      });
      const digestAfterMatch = digest();

      // (2) MISMATCH: the SAME oracle against a live reading that drifted
      // match_engine_cron's schedule ("0 * * * *" -> "5 * * * *").
      const abortLines = [];
      const abortCode = await preflightCronRepoint({
        seams: createSeams({ sqlRunner: fixtureSql({ cronJobRows: movedProd.data }) }),
        manifestPath: manifestFixturePath,
        log: (x) => abortLines.push(String(x)),
      });
      const digestAfterAbort = digest();

      // (3) MARKER FAILURE: refuses with 3, and — proven by the seam tally,
      // never merely by the exit code — the cron.job read is NEVER reached.
      const markerLines = [];
      const markerSeams = createSeams({ sqlRunner: fixtureSql({ cronJobRows: cleanProd.data, marker: null }) });
      const sqlBefore = markerSeams.tally.sql;
      const markerCode = await preflightCronRepoint({
        seams: markerSeams,
        manifestPath: manifestFixturePath,
        log: (x) => markerLines.push(String(x)),
      });
      const sqlDelta = markerSeams.tally.sql - sqlBefore;
      const digestAfterMarker = digest();

      // (4) SOURCE SCAN: the exported function's own body carries no write
      // call — the region is anchored STRUCTURALLY, by the documented
      // placement ("immediately after captureManifest") rather than by the
      // function's own name: this scenario's source runs BEFORE the real
      // declaration in the file and calls it (and now also names
      // captureManifest) many times over, so searching for either name as a
      // CONTIGUOUS literal would find THIS scenario's own text first, not the
      // declaration below. `.join("")` keeps the searched phrase from ever
      // appearing contiguously in this scenario's own source bytes, so the
      // only place it can match is the real declaration.
      const runnerSrc = readFileSync(fileURLToPath(import.meta.url), "utf8");
      const prevExportAnchor = ["export async function ", "captureManifest", "({"].join("");
      const prevExportIdx = runnerSrc.indexOf(prevExportAnchor);
      const startRe = /\nexport /g;
      startRe.lastIndex = prevExportIdx >= 0 ? prevExportIdx + prevExportAnchor.length : 0;
      const startMatch = prevExportIdx >= 0 ? startRe.exec(runnerSrc) : null;
      const regionStart = startMatch ? startMatch.index + 1 : -1; // +1 skips the leading \n
      const endRe = /\nexport /g;
      endRe.lastIndex = regionStart >= 0 ? regionStart + "export ".length : 0;
      const endMatch = regionStart >= 0 ? endRe.exec(runnerSrc) : null;
      const regionEnd = endMatch ? endMatch.index : runnerSrc.length;
      const region = regionStart >= 0 ? runnerSrc.slice(regionStart, regionEnd) : "";
      // ⛔ COMMENTS ARE STRIPPED BEFORE THE SCAN, so this leg measures CODE
      // rather than comment PLACEMENT (164.5.1-REVIEW IN-04). It used to pass
      // only because the JSDoc spelling all three call names verbatim happens
      // to sit ABOVE the `export` the region starts at: a formatter moving
      // that doc inside the function, or any future in-body comment naming a
      // write call, would have turned this gate red for a reason that has
      // nothing to do with writes. A state scanner and not a regex, because a
      // `//` INSIDE a string literal must not swallow the rest of its line —
      // that direction would HIDE a real call and read GREEN.
      const stripJsComments = (src) => {
        let out = "";
        let i = 0;
        let quote = null;
        while (i < src.length) {
          const c = src[i];
          const next = src[i + 1];
          if (quote) {
            out += c;
            if (c === "\\") {
              out += next === undefined ? "" : next;
              i += 2;
              continue;
            }
            if (c === quote) quote = null;
            i += 1;
          } else if (c === '"' || c === "'" || c === "`") {
            quote = c;
            out += c;
            i += 1;
          } else if (c === "/" && next === "/") {
            while (i < src.length && src[i] !== "\n") i += 1;
          } else if (c === "/" && next === "*") {
            i += 2;
            while (i < src.length && !(src[i] === "*" && src[i + 1] === "/")) i += 1;
            i += 2;
          } else {
            out += c;
            i += 1;
          }
        }
        return out;
      };
      // CALIBRATION of the stripper itself, on a synthetic snippet: a scan
      // whose stripper silently removed everything would report "no writes"
      // forever. Each write name below sits in exactly ONE of the three
      // positions, so each assertion is sharp.
      const commentProbe = [
        'const s = "http://example/ok"; appendFileSync(d);',
        "/* writeFileSync(b) */",
        "noop(); // mkdirSync(c)",
      ].join("\n");
      const probeStripped = stripJsComments(commentProbe);
      const codeOnly = stripJsComments(region);
      const writeCallNames = ["writeFileSync", "appendFileSync", "mkdirSync"];
      const writesFound = writeCallNames.filter((name) => codeOnly.includes(name));

      pass =
        expect(
          prevExportIdx >= 0 && regionStart >= 0 && region.includes("async function ") && region.includes("preflightCronRepoint"),
          "ANCHOR: the export immediately after captureManifest resolves and its body names the repoint verb — a miss here would degenerate the source scan to an empty or wrong region",
        ) &&
        expect(
          digestBefore === digestAfterMatch,
          "the committed manifest.json fixture is BYTE-IDENTICAL before and after the MATCH invocation (sha256 of the file, not a mtime check)",
        ) &&
        expect(matchCode === 0, `a live reading matching the oracle returns 0 (got ${matchCode})`) &&
        expect(matchLines.some((l) => l.includes(FIXTURE_DB_MARKER)), "the marker is LOGGED on the match path") &&
        expect(
          abortCode === 1,
          `a live reading that drifted on match_engine_cron's schedule returns NON-ZERO — 'the comparison ran and found something' (got ${abortCode})`,
        ) &&
        expect(abortLines.some((l) => l.includes("match_engine_cron")), "the drifting jobname is NAMED") &&
        expect(
          abortLines.every((l) => !l.includes("vault.decrypted_secrets") && !l.includes("net.http_post") && !l.includes("DO $$")),
          "and the command TEXT is never printed, even on the abort path — only kind, subject and remedy reach the log",
        ) &&
        expect(
          digestBefore === digestAfterAbort,
          "'writes nothing' is a BYTE-DIGEST equality, not an assumption — the fixture is unchanged after the ABORT invocation too, so a verb that aborted by writing would still fail this leg",
        ) &&
        expect(markerCode === 3, `a marker read that fails refuses with 3, never a verdict (got ${markerCode})`) &&
        expect(
          markerLines.some((l) => l.includes("Nothing was written.")),
          "the marker refusal carries the same sentence every other refusal in this verb does",
        ) &&
        expect(
          sqlDelta === 1,
          `the marker refusal NEVER reaches the comparison — only ONE sql seam call happened, the marker query itself (got ${sqlDelta})`,
        ) &&
        expect(digestBefore === digestAfterMarker, "and the fixture is unchanged after the MARKER-FAILURE invocation too") &&
        expect(
          probeStripped.includes("appendFileSync"),
          "CALIBRATION: the comment stripper keeps CODE, and a `//` inside a string literal does not swallow the rest of its line — a stripper that ate either would report 'no writes' for a function full of them",
        ) &&
        expect(
          !probeStripped.includes("writeFileSync"),
          "CALIBRATION: a write-call name inside a BLOCK comment is stripped",
        ) &&
        expect(
          !probeStripped.includes("mkdirSync"),
          "CALIBRATION: a write-call name inside a LINE comment is stripped",
        ) &&
        expect(
          codeOnly.includes("compareManifest") && codeOnly.length > 400,
          `CALIBRATION: stripping leaves the function's actual CODE behind (${codeOnly.length} byte(s)) — an over-eager stripper would make the scan below vacuous`,
        ) &&
        expect(
          writesFound.length === 0,
          `the function's own CODE, comments stripped, carries zero occurrences of any write-call name (found: ${writesFound.join(", ") || "none"}) — a future edit that adds one reddens this scenario, and a comment that merely NAMES one does not`,
        ) &&
        pass;
    }
  }

  // -------------------------------------------------------------------------
  scenario("no env VALUE reaches the log or a defect row (threat T-164.1-01)");
  // -------------------------------------------------------------------------
  {
    const fx = loadFixture("pyapi06", "keyed-401.json");
    if (!fx.ok) {
      pass = expect(false, fx.reason) && pass;
    } else {
      const SENTINEL_KEY = "SENTINEL-KEY-9f3a";
      const SENTINEL_URL = "https://sentinel.invalid";
      const env = { ANALYTICS_BASE_URL: SENTINEL_URL, ANALYTICS_SERVICE_KEY: SENTINEL_KEY };
      const lines = [];
      const seams = createSeams({ fetchImpl: fixtureFetch(fx.data, env) });
      const r = await runProber({
        arms: [PYAPI06_ARM],
        env,
        seams,
        armsFloor: 1,
        log: (s) => lines.push(s),
      });
      const d = r.defects[0] || {};
      pass =
        expect(r.exitCode === 1, `the sentinel run is a DEFECT run, so detail lines are actually printed (got ${r.exitCode})`) &&
        expect(d.kind === "pyapi06-keyed-refused", `and it is the expected defect (got ${d.kind})`) &&
        expect(lines.length > 0, `the run printed something to scan (${lines.length} line(s))`) &&
        expect(
          lines.every((l) => l.includes(SENTINEL_KEY) === false),
          "no captured log line contains the sentinel KEY value",
        ) &&
        expect(
          lines.every((l) => l.includes(SENTINEL_URL) === false),
          "no captured log line contains the sentinel BASE URL value",
        ) &&
        expect(
          String(d.detail).includes(SENTINEL_KEY) === false && String(d.remedy).includes(SENTINEL_KEY) === false,
          "neither the defect detail nor its remedy contains the sentinel KEY value",
        ) &&
        expect(
          lines.some((l) => l === "credential: ANALYTICS_SERVICE_KEY present"),
          "the credential line reports the NAME as present — names are printed, values are not",
        ) &&
        pass;
    }
  }

  // -------------------------------------------------------------------------
  scenario("a railway ssh that exits 255 with no PROBE line is mt5-ssh-transport, and the exit status is REPORTED not obeyed");
  // -------------------------------------------------------------------------
  {
    const fx = loadFixtureText("mt5", "no-probe-line.txt");
    if (!fx.ok) {
      pass = expect(false, fx.reason) && pass;
    } else {
      const seams = createSeams({
        sshRunner: fixtureSsh({
          stdout: fx.data,
          status: 255,
          stderr: "kex_exchange_identification: connection closed by remote host",
        }),
      });
      const r = await runProber({
        arms: [MT5_MOD.ARM],
        env: { ...SELFTEST_ENV },
        seams,
        armsFloor: 1,
        log: quiet,
      });
      const d = r.defects[0] || {};
      // ⛔ THE ABSENCE LEG IS ITS OWN STATEMENT, AND ITS LIST IS ROSTER-DERIVED.
      //    As a by-name list at the tail of an `&&` chain it could not fail:
      //    `defects.length === 1` and `d.kind === "mt5-ssh-transport"` had
      //    already passed, so an absence check over a list that excludes
      //    mt5-ssh-transport was true BY CONSTRUCTION — and on any earlier red
      //    the `&&` short-circuited before it ever ran. Two changes make it a
      //    reading: the list is `VERDICT_KINDS` minus the expected kind, so it
      //    WIDENS BY ITSELF when a kind is registered (absence list C at
      //    `noDefectOfKind`'s roster-derived call site already spells it this
      //    way), and the leg is evaluated even when the `d.kind` pin is red —
      //    which is the only run in which it has anything to say.
      pass = expect(r.exitCode === 1, `a 255 with no PROBE line exits 1 (got ${r.exitCode})`) && pass;
      pass =
        expect(r.defects.length === 1, `it ISOLATES one defect (got ${r.defects.length}: ${r.defects.map((x) => x.kind).join(", ")})`) && pass;
      pass = expect(d.kind === "mt5-ssh-transport", `the kind is mt5-ssh-transport (got ${d.kind})`) && pass;
      pass =
        expect(
          String(d.detail).includes("railway ssh exit 255"),
          `the detail REPORTS the CLI's own exit status (${JSON.stringify(d.detail)}) — mt5-diag.sh's own ssh-into-grep pipeline throws that status away`,
        ) && pass;
      pass =
        expect(
          String(d.detail).includes("connection closed by remote host"),
          "and carries the first redacted stderr line, which is the only part of stderr that may be printed",
        ) && pass;
      pass =
        expect(
          !String(d.detail).includes("python3: command not found"),
          "and does NOT echo raw ssh stdout beside a stderr message — stdout is quoted only when stderr is empty",
        ) && pass;
      pass =
        expect(
          noDefectOfKind(
            r.defects,
            VERDICT_KINDS.filter((k) => k !== "mt5-ssh-transport"),
          ),
          `a transport failure is NOT reported as any statement about the terminal — nothing was measured about MT5 at all (absence spelled through the ${VERDICT_KINDS.length - 1} other verdict kinds, not a hand-typed list)`,
        ) && pass;

      // ⛔ THE POSITIVE CONTROL FOR THE SAME PROPERTY, and the more dangerous
      // direction. `scripts/mt5-diag.sh:45-46` pipes ssh into `grep '^PROBE '`,
      // so the PIPE decides the exit and the CLI's own status is lost. Here the
      // two readings are independent — which must mean a CLI that exited
      // NON-ZERO while the terminal DID answer -10004 is still reported as
      // -10004, with its redeploy remedy, rather than downgraded to
      // "transport" and its check-your-token remedy. Without this leg the
      // scenario above would also pass an arm that treated any non-zero exit
      // as transport and never looked at stdout at all.
      const answered = loadFixtureText("mt5", "10004.txt");
      if (!answered.ok) {
        pass = expect(false, answered.reason) && pass;
      } else {
        const r2 = await runProber({
          arms: [MT5_MOD.ARM],
          env: { ...SELFTEST_ENV },
          seams: createSeams({
            sshRunner: fixtureSsh({ stdout: answered.data, status: 255, stderr: "connection closed" }),
          }),
          armsFloor: 1,
          log: quiet,
        });
        const d2 = r2.defects[0] || {};
        pass =
          expect(r2.defects.length === 1, `the non-zero-exit-WITH-a-PROBE-line run ISOLATES one defect (got ${r2.defects.length})`) &&
          expect(
            d2.kind === "mt5-no-ipc",
            `and it is the TERMINAL's verdict (${d2.kind}), not the transport's — the CLI exited 255 and the PROBE line was still read`,
          ) &&
          expect(
            d2.remedy === MT5_MOD.REMEDIES["mt5-no-ipc"],
            "so the operator gets the REDEPLOY remedy, not the check-your-token one a status-driven arm would have printed",
          ) &&
          pass;
      }
    }
  }

  // -------------------------------------------------------------------------
  scenario("THE BOUNDARY: the PROBER's own timeout is mt5-probe-timeout and is NEVER read as the terminal's -10005");
  // -------------------------------------------------------------------------
  {
    // ⛔ The one confusion this arm exists to prevent, in its most tempting
    // form: both states are "a timeout", and collapsing them would tell an
    // operator to go clear a modal dialog on a terminal that was never reached.
    const seams = createSeams({
      sshRunner: fixtureSsh({
        stdout: "",
        status: null,
        timedOut: true,
        measureFail: `railway ssh exceeded ${MT5_MOD.SSH_TIMEOUT_MS} ms`,
      }),
    });
    const r = await runProber({
      arms: [MT5_MOD.ARM],
      env: { ...SELFTEST_ENV },
      seams,
      armsFloor: 1,
      log: quiet,
    });
    const d = r.defects[0] || {};
    const byName = KIND_ASSERTIONS["mt5-probe-timeout"];
    // ⛔ SAME TREATMENT AS THE TRANSPORT SCENARIO'S ABSENCE LEG, for the same
    //    reason: a hand-typed list at the tail of an `&&` chain, behind pins
    //    that already fixed the outcome, is an assertion that cannot fail.
    //    Roster-derived, and its own statement.
    pass = expect(r.exitCode === 1, `a timed-out spawn exits 1 (got ${r.exitCode})`) && pass;
    pass =
      expect(r.defects.length === 1, `it ISOLATES one defect (got ${r.defects.length}: ${r.defects.map((x) => x.kind).join(", ")})`) && pass;
    pass = expect(d.kind === "mt5-probe-timeout", `the kind is mt5-probe-timeout (got ${d.kind})`) && pass;
    pass = expect(byName(d), "the independently spelled KIND_ASSERTIONS entry for mt5-probe-timeout agrees") && pass;
    pass = expect(d.arm === "mt5", `the defect is attributed to mt5 (got ${d.arm})`) && pass;
    pass =
      expect(
        d.remedy === MT5_MOD.REMEDIES["mt5-probe-timeout"],
        "it carries the mt5-probe-timeout remedy, which says this is OUR instrument's budget",
      ) && pass;
    pass =
      expect(
        String(d.detail).includes("-10005") && String(d.detail).includes("NOT"),
        `the detail says in words that this is NOT the terminal's -10005 (${JSON.stringify(d.detail)})`,
      ) && pass;
    pass =
      expect(
        noDefectOfKind(
          r.defects,
          VERDICT_KINDS.filter((k) => k !== "mt5-probe-timeout"),
        ),
        `and NONE of the states that would send an operator to the gateway fired — the prober blamed itself, correctly (absence spelled through the ${VERDICT_KINDS.length - 1} other verdict kinds, not a hand-typed list)`,
      ) && pass;
    pass =
      expect(
        MT5_MOD.REMEDIES["mt5-probe-timeout"] !== MT5_MOD.REMEDIES["mt5-ipc-timeout"],
        "the two 'timeout' remedies are different strings",
      ) && pass;
  }

  // -------------------------------------------------------------------------
  scenario("the COMMITTED probe reaches the container byte-for-byte, and the two IPC remedies are different (D-16, D-17)");
  // -------------------------------------------------------------------------
  {
    // Two claims, both machine-checked rather than argued:
    //   (a) T-164.1-16/17 — what was SENT decodes to exactly what is COMMITTED,
    //       and what is committed calls nothing but the three read-only methods.
    //   (b) success criterion 3 — the -10004 and -10005 DEFECT ROWS carry
    //       different remedy text. Not the table; the rows an operator reads.
    const py = MT5_MOD.MT5_PROBE_PY;
    const FORBIDDEN = [
      "login",
      "order_send",
      "order_check",
      "shutdown",
      "account_info",
      "history_deals",
      "positions_get",
      "symbol_select",
    ];
    const capture = [];
    const g = loadFixtureText("mt5", "ok.txt");
    if (!g.ok) {
      pass = expect(false, g.reason) && pass;
    } else {
      // ⭐ A CAPTURING logger rather than `quiet`. The OK info line is the only
      //    thing this arm tells an operator on a healthy terminal, and it is
      //    observable end-to-end nowhere else — `verdict.info` is one call
      //    short of the log, and the arm's source is not the string that
      //    reaches the Actions log or the auto-filed issue.
      const lines = [];
      const r = await runProber({
        arms: [MT5_MOD.ARM],
        env: { ...SELFTEST_ENV },
        seams: createSeams({ sshRunner: fixtureSsh({ stdout: g.data, capture }) }),
        armsFloor: 1,
        log: (s) => lines.push(s),
      });
      const argv = capture[0] || [];
      // The payload now lives INSIDE the single word after `--` (see
      // buildProbeArgv), so read it from there rather than from a separate
      // `-c` element, which no longer exists.
      const dashC = argv[argv.indexOf("--") + 1] || "";
      const b64 = (dashC.match(/b64decode\('([^']*)'\)/) || [])[1] || "";
      const sent = b64 ? Buffer.from(b64, "base64").toString("utf8") : "";

      // The two IPC rows, produced by the SHIPPING path on their own fixtures.
      const rowFor = async (fixture) => {
        const fx = loadFixtureText("mt5", fixture);
        if (!fx.ok) return null;
        const rr = await runProber({
          arms: [MT5_MOD.ARM],
          env: { ...SELFTEST_ENV },
          seams: createSeams({ sshRunner: fixtureSsh({ stdout: fx.data }) }),
          armsFloor: 1,
          log: quiet,
        });
        return rr.defects[0] || null;
      };
      const row4 = await rowFor("10004.txt");
      const row5 = await rowFor("10005.txt");

      pass =
        expect(r.exitCode === 0, `the probe ran green against ok.txt (got ${r.exitCode})`) &&
        expect(capture.length === 1, `exactly ONE railway ssh spawn (got ${capture.length}) — every extra call into the container is another chance to wedge the terminal`) &&
        expect(
          argv[0] === "ssh" && String(argv[argv.indexOf("--") + 1]).startsWith("HOME=/config python3 "),
          `the argv is a single ssh exec of python3 with the HOME that holds mt5linux (${JSON.stringify(argv.slice(0, 9))})`,
        ) &&
        // ⛔ THE ARM'S ONLY DEFENCE AGAINST A COMMAND THAT NEVER RUNS.
        // Railway CLI 4.36.1 JOINS every word after `--` with spaces and hands
        // the result to `sh -c` inside the container. The fixture seam never
        // joins argv, so a broken split is INVISIBLE to every other scenario
        // here — this arm shipped once as three words (`python3`, `-c`, the
        // one-liner) and would have made every hourly run report
        // `mt5-ssh-transport` with a remedy blaming the operator's token.
        // `sh -n` parses without executing, so this is safe and offline.
        expect(
          (() => {
            const joined = argv.slice(argv.indexOf("--") + 1).join(" ");
            const r = spawnSync("sh", ["-n", "-c", joined], { encoding: "utf8" });
            return r.status === 0;
          })(),
          "and the words after `--`, JOINED THE WAY THE CLI JOINS THEM, are a syntactically valid shell command — three bare words die on the `(` before python starts",
        ) &&
        // The positive control: the broken shape MUST fail the same check, or
        // the assertion above is passing for a reason unrelated to the split.
        expect(
          (() => {
            const b64 = Buffer.from(MT5_MOD.MT5_PROBE_PY, "utf8").toString("base64");
            const broken = ["python3", "-c", "import base64;exec(base64.b64decode('" + b64 + "'))"].join(" ");
            return spawnSync("sh", ["-n", "-c", broken], { encoding: "utf8" }).status !== 0;
          })(),
          "CALIBRATION: the three-word shape this arm used to emit is REJECTED by the same check",
        ) &&
        expect(
          argv[argv.indexOf("-p") + 1] === SELFTEST_ENV.RAILWAY_PROJECT_ID &&
            argv[argv.indexOf("-e") + 1] === SELFTEST_ENV.RAILWAY_ENVIRONMENT &&
            argv[argv.indexOf("-s") + 1] === SELFTEST_ENV.RAILWAY_MT5_SERVICE,
          "the ONLY variables that reach the CLI are the -p / -e / -s flags, which it consumes itself and never passes into the container",
        ) &&
        expect(
          sent === py,
          "and the base64 payload decodes to MT5_PROBE_PY BYTE-FOR-BYTE — no run-time interpolation reached the container (T-164.1-16)",
        ) &&
        expect(
          argv.every((a) => !String(a).includes(SELFTEST_ENV.RAILWAY_API_TOKEN)),
          "the token is in NO argv element — it travels only in the child env (T-164.1-18)",
        ) &&
        expect(
          FORBIDDEN.every((t) => !py.includes(t)) && !py.includes("${"),
          `the committed body contains none of [${FORBIDDEN.join(", ")}] and no interpolation marker — the mt5-diag.sh rule, machine-checked (T-164.1-17)`,
        ) &&
        expect(
          py.includes("initialize()") && py.includes("last_error()") && py.includes("terminal_info()"),
          "and it DOES call all three read-only methods — a body that stopped calling terminal_info() would measure nothing while still passing the forbidden-call check",
        ) &&
        expect(
          py.includes(`host="${MT5_MOD.RPYC_HOST}"`) && py.includes(`port=${MT5_MOD.RPYC_PORT}`),
          `the rpyc coordinates are LITERALS in the constant and agree with the exported RPYC_HOST/RPYC_PORT (${MT5_MOD.RPYC_HOST}:${MT5_MOD.RPYC_PORT})`,
        ) &&
        expect(
          row4 !== null && row5 !== null && row4.kind === "mt5-no-ipc" && row5.kind === "mt5-ipc-timeout",
          `the two IPC fixtures produce the two IPC kinds (${row4 && row4.kind} / ${row5 && row5.kind})`,
        ) &&
        expect(
          row4.remedy !== row5.remedy && row4.remedy.length >= 40 && row5.remedy.length >= 40,
          "⛔ SUCCESS CRITERION 3: the -10004 and -10005 DEFECT ROWS carry DIFFERENT remedy text, each substantial",
        ) &&
        expect(
          row4.remedy.includes("redeploy") && row5.remedy.includes("VNC") && row5.remedy.includes("does NOT fix"),
          "and they say OPPOSITE things: -10004 says redeploy, -10005 says the VNC console because a redeploy does NOT fix it (the Wine prefix is on the persistent volume)",
        ) &&
        expect(
          row4.subject === "-10004" && row5.subject === "-10005",
          `each row names its own code as the subject (${row4.subject} / ${row5.subject})`,
        ) &&
        pass;

      // ─── 164.8.3 CRITERION 7 — the OK info line's FIELD SET ──────────────
      // D-05 settles the shape at two booleans exactly, because
      // `docs/runbooks/mt5-go-live.md` Step 2 states the verification as
      // "terminal_info() must report connected: true AND trade_allowed: true.
      // Both, not either". This group pins that SET on the CAPTURED LOG LINE.
      //
      // ⛔ FOUR SEPARATE `expect` CALLS, each its own statement rather than a
      //    link in an `&&` chain, so one broken property names itself instead
      //    of crediting a single RED to four controls — and so a failure in
      //    the first does not silently prevent the other three from running.
      //
      // ⚠️ THE NEGATIVE IS WRITTEN OVER A RUNTIME STRING, NEVER OVER SOURCE.
      //    `arms/mt5.mjs` legitimately MENTIONS `build` in the comment
      //    explaining why the field was dropped; a source grep would make that
      //    comment self-invalidating. The line an operator reads is the only
      //    honest place to assert what the arm stopped printing.
      const mt5Lines = lines.map(String).filter((l) => l.startsWith("mt5: "));
      const infoLine = String(mt5Lines[0] || "");
      const carriesBuild = (s) => /build=/.test(s);
      // CALIBRATION input for the negative below.
      //
      // ⛔ THE MUTANT IS DERIVED FROM THE LIVE LINE, NEVER TYPED. This leg
      //    shipped as `` `${infoLine} build=6182` `` — the mutant carried the
      //    exact literal `carriesBuild` greps for, so BOTH halves were true no
      //    matter what the arm did. It proved only that the predicate is not
      //    INVERTED; it said nothing about the system, unlike CRITERION 2's
      //    leg (d), which splices a live `REMEDIES` string.
      //
      //    So the mutant now RENAMES a field the arm REALLY EMITTED: the `=`
      //    is borrowed from the arm's own output instead of being typed here.
      //    What that buys, concretely and measured: if the arm ever printed an
      //    excluded D-05 field with a NON-`=` separator — ` build:6182` — the
      //    negative below passes VACUOUSLY (`/build=/` does not match
      //    `build:6182`) and its ok line reads "carries NO build=" beside a log
      //    line that carries one. Under the typed mutant the whole self-test
      //    stayed 80/80 and exit 0 through exactly that. Under this one the leg
      //    goes RED, because the renamed tail loses its `=` too.
      //
      // ⚠️ WHAT IT DOES NOT CLAIM: this is still a calibration, not a second
      //    negative. It says the predicate can REJECT a build-bearing line
      //    derived from the arm's own field syntax. The assertion that the
      //    shipped line carries no build field is the leg below it.
      const lastField = infoLine.slice(infoLine.lastIndexOf(" ") + 1);
      const withBuild = `${infoLine} ${lastField.replace(/^[^=]*/, "build")}`;
      pass =
        expect(
          mt5Lines.length === 1,
          `164.8.3 CRITERION 7: the green ok.txt run logs EXACTLY ONE "mt5: " line (got ${mt5Lines.length}: ${JSON.stringify(mt5Lines)})`,
        ) && pass;
      pass =
        expect(
          infoLine.includes("connected="),
          `164.8.3 CRITERION 7: that line names connected= — half of the runbook's two-field criterion (${JSON.stringify(infoLine)})`,
        ) && pass;
      pass =
        expect(
          infoLine.includes("trade_allowed="),
          `164.8.3 CRITERION 7: that line names trade_allowed= — the other half, and "both, not either" is the criterion (${JSON.stringify(infoLine)})`,
        ) && pass;
      pass =
        expect(
          !carriesBuild(infoLine),
          `164.8.3 CRITERION 7: and it carries NO build= — D-05 says two booleans exactly, and build is one of the three fields the founder excluded (${JSON.stringify(infoLine)})`,
        ) && pass;
      pass =
        expect(
          withBuild !== infoLine && carriesBuild(withBuild),
          `164.8.3 CRITERION 7 CALIBRATION: the mutant — the live line with its OWN LAST FIELD renamed to build, so the "=" comes from the arm and not from this file — differs from the original AND the same negative predicate REJECTS it. A RED here means the arm's field syntax has drifted away from the "build=" the negative above greps for, so that negative has stopped being able to see an excluded field (mutant: ${JSON.stringify(withBuild)})`,
        ) && pass;

      // ─── 164.8.3 CRITERION 7 — the WHOLE-LINE pin ────────────────────────
      //
      // ⛔ THIRD RECURRENCE OF ONE SHAPE, SO THIS IS A MECHANISM AND NOT A
      //    THIRD WIDENING. The control on this line has now been outrun twice,
      //    each time by something its own message claimed to cover:
      //      1. `build=` alone — one spelling carrying an exhaustive claim.
      //         ` tradeapi_disabled=false` shipped GREEN, 80/80, exit 0.
      //      2. a field-NAME SET — but `[...new Set(names)]` COLLAPSES a
      //         duplicate, so an APPENDED fifth token `connected=C:\MT5\...`
      //         shipped GREEN; and nothing constrained the VALUE side, so
      //         `trade_allowed=true;path=C:\MT5\...` shipped GREEN too.
      //    Both put a Windows path on a PUBLIC Actions log, beside a message
      //    asserting "NOTHING else reaches the public log".
      //    `[164.8.4-SCOPE-DEPTH-AXIS]` names the remedy at a third
      //    recurrence: make the claim and the check agree BY CONSTRUCTION,
      //    rather than widening the check one axis at a time.
      //
      // ⭐ ONE anchored pin does every axis at once — the field NAMES, their
      //    ORDER, the TOKEN COUNT (`^`/`$` is what kills the de-dup hole) and
      //    the VALUE domain. A field cannot be added, renamed, reordered,
      //    duplicated, or smuggled inside a value without this going RED.
      // ⚠️ It pins the line the SELF-TEST builds from fixtures, so a value
      //    domain listed here is a claim about the arm's formatting, not about
      //    the terminal: `undefined`/`null` are admitted because
      //    `String(ti.connected)` produces them when the key is absent.
      const INFO_LINE_PIN =
        /^mt5: initialize=true last_error=(none|-?\d+) connected=(true|false|undefined|null) trade_allowed=(true|false|undefined|null)$/;
      // Both mutants are DERIVED from the arm's own output, never typed — the
      // rule IN-01 established directly above. (a) appends a whole token whose
      // NAME is already permitted, the shape the field-set control missed;
      // (b) appends the same text INSIDE the final value, with no space.
      const mutantAppendedToken = `${infoLine} ${lastField}`;
      const mutantInValue = `${infoLine};${lastField}`;

      pass =
        expect(
          INFO_LINE_PIN.test(infoLine),
          `164.8.3 CRITERION 7 (E): the info line matches the whole-line pin EXACTLY — field names, order, token count and value domain, anchored end to end, so nothing reaches the PUBLIC Actions log that D-05 did not authorise (got ${JSON.stringify(infoLine)})`,
        ) && pass;
      pass =
        expect(
          mutantAppendedToken !== infoLine && !INFO_LINE_PIN.test(mutantAppendedToken),
          `164.8.3 CRITERION 7 (E-CALIBRATION a): APPENDING A WHOLE TOKEN whose name is already permitted differs from the original AND the pin REJECTS it. ⛔ A RED here means the token-count anchor has been lost and a duplicate-named field would ship green — the exact escape that defeated the field-set control this pin replaced (mutant: ${JSON.stringify(mutantAppendedToken)})`,
        ) && pass;
      pass =
        expect(
          mutantInValue !== infoLine && !INFO_LINE_PIN.test(mutantInValue),
          `164.8.3 CRITERION 7 (E-CALIBRATION b): SMUGGLING the same text INSIDE the final value, with no space, differs from the original AND the pin REJECTS it. ⛔ A RED here means the value domain has stopped being pinned and a production path could ride inside a permitted field (mutant: ${JSON.stringify(mutantInValue)})`,
        ) && pass;
    }
  }

  // -------------------------------------------------------------------------
  scenario("164.8.3 CRITERION 2: the -6 DEFECT ROW instructs instead of sending the operator to a lookup table, and the residual bucket still DISCRIMINATES (C2, C4, D-03, D-04)");
  // -------------------------------------------------------------------------
  {
    // ⛔ EVERY ASSERTION BELOW READS THE DEFECT ROW AN OPERATOR SEES, never
    // `arm.REMEDIES` directly. A table assertion would stay green even if
    // `addDefect` stopped attaching the remedy to the row — the one failure
    // that empties the operator's instruction while leaving the table perfect.
    //
    // ⛔ AND THE NEGATIVE IS A ROW PREDICATE, NOT A SOURCE GREP. The surviving
    // `mt5-terminal-error` remedy legitimately still tells the operator to read
    // the reported code against the MT5 error table — CORRECT advice for a
    // genuinely unenumerated code such as the -2 that `init-false-other.txt`
    // carries. A grep of `arms/mt5.mjs` for that sentence would therefore be
    // permanently red, or would have to be narrowed into something that
    // measures nothing. The row string is the only honest place to assert it.
    const rowFor = async (fixture) => {
      const fx = loadFixtureText("mt5", fixture);
      if (!fx.ok) return null;
      const rr = await runProber({
        arms: [MT5_MOD.ARM],
        env: { ...SELFTEST_ENV },
        seams: createSeams({ sshRunner: fixtureSsh({ stdout: fx.data }) }),
        armsFloor: 1,
        log: quiet,
      });
      return rr.defects[0] || null;
    };
    const row6 = await rowFor("6.txt");
    const rowIpc = await rowFor("10005.txt");
    const rowOther = await rowFor("init-false-other.txt");
    const rowNull = await rowFor("terminal-info-null.txt");

    // The two predicates are written ONCE and applied to BOTH the real string
    // and its mutant, so a calibration can never drift from the assertion it
    // calibrates.
    const saysLookUpTheCode = (s) => /error\s+table/i.test(String(s));
    // A six-or-more-digit run is the shape of an MT5 account number, and every
    // remedy here is printed into a PUBLIC Actions log and copied verbatim into
    // a PUBLIC issue. The dated `2026-08-13` the -6 remedy legitimately carries
    // is four digits between word boundaries and does not match.
    const hasAccountShapedRun = (s) => /\b[0-9]{6,}\b/.test(String(s));

    if (row6 === null || rowIpc === null || rowOther === null || rowNull === null) {
      pass =
        expect(
          false,
          `all four mt5 fixtures must produce a defect row (6.txt=${row6 && row6.kind}, 10005.txt=${rowIpc && rowIpc.kind}, init-false-other.txt=${rowOther && rowOther.kind}, terminal-info-null.txt=${rowNull && rowNull.kind})`,
        ) && pass;
    } else {
      // The mutant is the REAL forbidden sentence, taken from the remedy that
      // still legitimately carries it — not a paraphrase this file invented.
      const spliced = `${row6.remedy} ${MT5_MOD.REMEDIES["mt5-terminal-error"]}`;
      const mt5Kinds = DEFECT_KINDS.filter((k) => k.startsWith("mt5-"));
      const remedyEntries = Object.entries(MT5_MOD.REMEDIES);
      const offenders = remedyEntries.filter(([, v]) => hasAccountShapedRun(v)).map(([k]) => k);
      // ⛔ SYNTHETIC, and it must stay synthetic: a repeated digit that is not
      // an account, appended to an in-memory copy. No real account number may
      // be written anywhere in this repo, least of all in a calibration.
      const digitMutant = `${row6.remedy} account 99999999`;
      // ⛔ THE REMEDY IS READ AS PLAIN TEXT, IN BOTH PLACES IT LANDS. The
      // auto-issue step wraps the whole table in a FENCED CODE BLOCK
      // (`["```", armsLine, "", table, "```"].join("\n")`) and the Actions log
      // is plain text, so markdown emphasis is never rendered — an operator
      // reads the asterisks themselves. The -6 remedy shipped with
      // `**Journal**` and `*Tools → Options → Expert Advisors*`, which put
      // literal punctuation around the two things this phase exists to tell
      // the operator to look at. Every other remedy in the table already used
      // plain prose, so this control lands at zero offenders rather than
      // grandfathering anything.
      // ⚠️ BACKTICKS ARE DELIBERATELY NOT SCANNED. Three remedies use them for
      // file and command names and they are this table's settled convention;
      // widening this scan to cover them would red four rows to no benefit.
      const emphasised = remedyEntries.filter(([, v]) => String(v).includes("*")).map(([k]) => k);
      const emphasisMutant = `${row6.remedy} read the **Journal** tab`;

      // ⛔ ELEVEN SEPARATE `expect` CALLS, each its own statement rather than a
      //    link in an `&&` chain — the same rule CRITERION 7 states thirty
      //    lines above, applied here because `expect()` RETURNS FALSE on a red
      //    and `&&` short-circuits. In the chain this replaced, a rename of
      //    branch (6b) reddened (a) and then SKIPPED (b) through
      //    (g-calibration) — including (g), the only gate in this repo standing
      //    between an MT5 account number and a world-readable Actions log. One
      //    unrelated regression must not blind the disclosure control, and one
      //    RED must not be credited to eleven controls.
      //    The `if (row6 === null || …)` guard above already covers the only
      //    case where a later leg could THROW, so nothing here depended on the
      //    short-circuit for safety.
      pass =
        expect(
          row6.kind === "mt5-not-authorized" && row6.subject === "-6",
          `(a) the -6 fixture's ROW is mt5-not-authorized on subject -6 (got ${row6.kind} / ${row6.subject})`,
        ) && pass;
      pass =
        expect(
          row6.remedy.includes("VNC console") &&
            row6.remedy.includes("Save password") &&
            row6.remedy.includes("Expert Advisors") &&
            row6.remedy.includes("Journal"),
          `(b) ⛔ SUCCESS CRITERION 2: the -6 ROW's remedy names all FOUR required elements — VNC console=${row6.remedy.includes("VNC console")}, "Save password"=${row6.remedy.includes("Save password")}, Expert Advisors=${row6.remedy.includes("Expert Advisors")}, Journal=${row6.remedy.includes("Journal")}`,
        ) && pass;
      pass =
        expect(
          saysLookUpTheCode(row6.remedy) === false,
          "(c) ⛔ SUCCESS CRITERION 2, THE NEGATIVE: the -6 ROW's remedy carries NO lookup-table instruction — -6 has exactly one cause and exactly one remedy, so sending the operator to an error table IS the defect this phase removed, and it cost two real investigations",
        ) && pass;
      pass =
        expect(
          spliced !== row6.remedy && saysLookUpTheCode(spliced) === true,
          "(d) CALIBRATION for (c): the SAME predicate REJECTS an in-memory copy of the -6 remedy with the catch-all's own lookup sentence spliced back in — so (c) is a reading, not a predicate only ever shown passing input",
        ) && pass;
      pass =
        expect(
          row6.remedy !== rowOther.remedy && row6.remedy.length >= 40 && rowOther.remedy.length >= 40,
          `(e1) the -6 row and the residual row carry DIFFERENT remedy text, each substantial (${row6.remedy.length} / ${rowOther.remedy.length} chars)`,
        ) && pass;
      pass =
        expect(
          /modal/i.test(row6.remedy) === false && rowIpc.remedy.includes("Journal") === false,
          "(e2) and the -6 and -10005 instructions cannot CONVERGE: the -6 remedy carries none of -10005's distinguishing modal-dialog wording, and the -10005 remedy does not name the Journal — two near-duplicates would pass the exact-string uniqueness gate and still fail the operator",
        ) && pass;
      pass =
        expect(
          rowOther.kind === "mt5-terminal-error" && rowNull.kind === "mt5-terminal-error",
          `(f1) ⛔ SUCCESS CRITERION 4: BOTH catch-all fixtures still produce mt5-terminal-error (got ${rowOther.kind} / ${rowNull.kind}) — the residual bucket was NARROWED by -6 leaving it, not emptied`,
        ) && pass;
      pass =
        expect(
          rowOther.subject !== rowNull.subject,
          `(f2) and their SUBJECTS DIFFER (${rowOther.subject} / ${rowNull.subject}) — one row comes from branch (8)'s unenumerated code and one from branch (7)'s null terminal_info, so the bucket still DISCRIMINATES rather than merely still existing`,
        ) && pass;
      pass =
        expect(
          mt5Kinds.length > 0 && mt5Kinds.every((k) => typeof MT5_MOD.REMEDIES[k] === "string"),
          `(g0) the scan below ranges over a LIVE, COMPLETE table: every one of the ${mt5Kinds.length} mt5-* kinds registered in DEFECT_KINDS has a remedy string, so a green scan over a stale or half-landed REMEDIES is impossible`,
        ) && pass;
      pass =
        expect(
          offenders.length === 0,
          `(g) THE PUBLIC-LOG CONTROL: no mt5 remedy carries a six-or-more-digit run — the shape of an MT5 account number in a world-readable Actions log and a world-readable issue (offenders: ${offenders.join(", ") || "none"} of ${remedyEntries.length} scanned)`,
        ) && pass;
      pass =
        expect(
          digitMutant !== row6.remedy && hasAccountShapedRun(digitMutant) === true,
          "(g-calibration) the SAME predicate FIRES on an in-memory copy with a SYNTHETIC repeated-digit run appended — a real account number is never written anywhere, including here",
        ) && pass;
      pass =
        expect(
          emphasised.length === 0,
          `(g2) THE PLAIN-TEXT CONTROL: no mt5 remedy carries markdown emphasis — the auto-issue step wraps this table in a FENCED CODE BLOCK and the Actions log is plain text, so an asterisk is read by the operator as an asterisk, around the very words the -6 row exists to point at (offenders: ${emphasised.join(", ") || "none"} of ${remedyEntries.length} scanned)`,
        ) && pass;
      pass =
        expect(
          emphasisMutant !== row6.remedy && String(emphasisMutant).includes("*") === true,
          "(g2-calibration) the SAME predicate FIRES on an in-memory copy with emphasis markers spliced back in — so (g2) is a reading, not a predicate only ever shown passing input",
        ) && pass;

      // ─── (h) THE -6 ROW READS WHAT IT NARRATES ──────────────────────────
      // Branch (6b) used to key on the CODE ALONE while its detail asserted
      // two states it never consulted. These legs drive `classifyProbe`
      // DIRECTLY with synthetic transcripts, because the states in question
      // (a live `initialize` beside a stale -6; a -6 beside a live
      // terminal_info) cannot be reached from a committed fixture without
      // inventing a production transcript. Nothing here is a real reading:
      // every field is hand-written in this file.
      const probeTranscript = (obj) => ({
        stdout: `Connecting to service mt5-gateway on environment production...\nPROBE ${JSON.stringify(obj)}\n`,
        status: 0,
        stderr: "",
        timedOut: false,
        measureFail: null,
      });
      const minusSix = [-6, "Terminal: Authorization failed"];
      const staleSix = MT5_MOD.classifyProbe(
        probeTranscript({ initialize: true, last_error: minusSix, terminal_info: null }),
      );
      const realSix = MT5_MOD.classifyProbe(
        probeTranscript({ initialize: false, last_error: minusSix, terminal_info: null }),
      );
      const sixWithInfo = MT5_MOD.classifyProbe(
        probeTranscript({
          initialize: false,
          last_error: minusSix,
          terminal_info: { connected: true, trade_allowed: false },
        }),
      );
      pass =
        expect(
          staleSix.kind === "mt5-terminal-error",
          `(h1) THE GUARD: a transcript with initialize=TRUE and a stale -6 is NOT reported as mt5-not-authorized — its row would have told the operator "initialize() failed" about a run where initialize returned true (got ${staleSix.kind})`,
        ) && pass;
      pass =
        expect(
          String(staleSix.detail).includes("initialize ok"),
          `(h1b) it falls to branch (7) instead, whose detail is TRUE of that state (${JSON.stringify(staleSix.detail)})`,
        ) && pass;
      pass =
        expect(
          realSix.kind === "mt5-not-authorized" && String(realSix.detail).includes("came back null"),
          `(h2) CALIBRATION for (h1): the SAME transcript with initialize=FALSE still IS mt5-not-authorized and still carries the null-terminal_info sentence — so (h1)'s verdict comes from the new guard, not from a transcript nothing can classify (got ${realSix.kind})`,
        ) && pass;
      pass =
        expect(
          sixWithInfo.kind === "mt5-not-authorized" && String(sixWithInfo.detail).includes("came back null") === false,
          `(h3) THE DERIVED CLAUSE: a -6 arriving BESIDE a live terminal_info is still mt5-not-authorized, but its detail no longer claims terminal_info came back null — the row cannot contradict its own transcript (${JSON.stringify(sixWithInfo.detail)})`,
        ) && pass;

      // ─── 164.8.3 IN-02 — branch (7) NAMES THE SHAPE IT READ ─────────────
      // `terminalInfoPresent` is `ti !== null && typeof ti === "object" &&
      // !Array.isArray(ti)`, so branch (7) catches a STRING, a NUMBER and an
      // ARRAY as well as null — while its detail said "returned null" about
      // all four. The string case is not hypothetical: `"present"` is the
      // sentinel this very arm used to emit before D-05, so a container
      // running a stale probe body produces it. Same synthetic-transcript
      // seam as (h1)-(h3); nothing here is a real reading.
      const tiString = MT5_MOD.classifyProbe(
        probeTranscript({ initialize: true, last_error: [1, "Success"], terminal_info: "present" }),
      );
      const tiArray = MT5_MOD.classifyProbe(
        probeTranscript({ initialize: true, last_error: [1, "Success"], terminal_info: [] }),
      );
      pass =
        expect(
          tiString.kind === "mt5-terminal-error" &&
            String(tiString.detail).includes("got string") &&
            String(tiString.detail).includes("null") === false,
          `(h4) THE SHAPE IS READ, NOT ASSERTED: a terminal_info that is the retired "present" STRING lands in branch (7) and its detail names string — it does not tell the operator terminal_info returned null about a run where it returned a string (${JSON.stringify(tiString.detail)})`,
        ) && pass;
      pass =
        expect(
          tiArray.kind === "mt5-terminal-error" && String(tiArray.detail).includes("got array"),
          `(h4b) and an ARRAY — the other shape the tightened guard rejects and \`typeof\` alone would call "object" — is named as an array (${JSON.stringify(tiArray.detail)})`,
        ) && pass;
      pass =
        expect(
          String(staleSix.detail).includes("got null") && String(staleSix.detail).includes("got string") === false,
          `(h5) CALIBRATION for (h4): the SAME branch on a GENUINELY null terminal_info says null — so the shape word is read off the value, not re-hardcoded to a different constant (${JSON.stringify(staleSix.detail)})`,
        ) && pass;
    }
  }

  // -------------------------------------------------------------------------
  scenario("FULL GREEN: all FIVE registered arms run at the SHIPPING floor and the run exits 0 (D-08 met)");
  // -------------------------------------------------------------------------
  {
    const built = allGreenSeams();
    if (!built.ok) {
      pass = expect(false, built.reason) && pass;
    } else {
      const lines = [];
      // ⚠️ NO `armsFloor` override — this scenario inherits the SHIPPING
      // default, because "the floor is met" is the claim under test.
      const r = await runProber({
        arms: ARMS,
        env: { ...SELFTEST_ENV },
        seams: built.seams,
        manifestPath: SELFTEST_MANIFEST_PATH,
        log: (s) => lines.push(s),
      });
      const slots = ARMS.reduce((n, a) => n + a.requiredEnv.length, 0);
      const names = [...new Set(ARMS.flatMap((a) => a.requiredEnv))];
      pass =
        expect(ARMS.length === ARMS_FLOOR, `the registry equals the pinned floor (${ARMS.length} arms, floor ${ARMS_FLOOR})`) &&
        expect(
          slots === 12 && names.length === 8,
          `the five arms declare ${slots} credential SLOTS across ${names.length} distinct NAMES — the live no-credential run's twelve credential-absent rows are these slots, not eight names double-counted`,
        ) &&
        expect(
          names.every((n) => typeof SELFTEST_ENV[n] === "string" && SELFTEST_ENV[n].length > 0),
          `every one of the ${names.length} names is set in this scenario's environment [${names.sort().join(", ")}]`,
        ) &&
        expect(r.exitCode === 0, `the all-green five-arm run exits 0 (got ${r.exitCode}; defects ${JSON.stringify(r.defects)})`) &&
        expect(r.defects.length === 0, `ZERO defects (got ${r.defects.length})`) &&
        expect(r.armsExecuted === 5, `all five arms executed (got ${r.armsExecuted})`) &&
        expect(r.armsBlocked === 0, `nothing was credential-blocked (got ${r.armsBlocked})`) &&
        expect(
          lines.some((l) => l.startsWith("arms: 5/5/0")),
          `the log prints "arms: 5/5/0" (got ${JSON.stringify(lines.find((l) => l.startsWith("arms: ")))})`,
        ) &&
        expect(
          ARMS.every((a) => (r.tallyByArm[a.name] || 0) >= 1),
          `every arm made at least one seam call of its own — an arm can be "executed" and measure nothing (per-arm tally ${JSON.stringify(r.tallyByArm)})`,
        ) &&
        expect(
          noDefectOfKind(r.defects, ["floor", "absurdity"]),
          "no floor and no absurdity at the shipping default — the instrument agrees with itself and the registry is complete",
        ) &&
        pass;
      console.log(`  [recorded] ${lines.find((l) => l.startsWith("arms: "))}`);
      console.log(`  [recorded] ${lines.find((l) => l.startsWith("seam-invocations: "))}`);
    }
  }

  // -------------------------------------------------------------------------
  scenario("CROSS-ARM: a pyapi06 fault and an mt5 fault in ONE run both reach the table, and all five arms still ran (D-04)");
  // -------------------------------------------------------------------------
  {
    // The D-04 scenario above proves aggregation WITHIN one arm. This proves it
    // ACROSS arms and ACROSS transports — an HTTP fault and an ssh fault in the
    // same run, with the two SQL arms green. A first-failure exit (OPS-08-F8)
    // would report whichever came first and hide the other outage until the
    // first was fixed.
    const py = loadFixture("pyapi06", "absent-200.json");
    const cronObs = loadFixture("cron-obs", "ok.json");
    const cronJob = loadFixture("cron-drift", "prod-ok.json");
    const mt5 = loadFixtureText("mt5", "10005.txt");
    const bad = [py, cronObs, cronJob, mt5].find((x) => !x.ok);
    if (bad) {
      pass = expect(false, bad.reason) && pass;
    } else {
      const lines = [];
      const seams = createSeams({
        fetchImpl: fixtureFetch(py.data, SELFTEST_ENV),
        sqlRunner: fixtureSql({ cronObs: cronObs.data, ttl: cronObs.data.ttl, cronJobRows: cronJob.data }),
        sshRunner: fixtureSsh({ stdout: mt5.data }),
        clock: () => new Date(cronObs.data.now),
      });
      const r = await runProber({
        arms: ARMS,
        env: { ...SELFTEST_ENV },
        seams,
        manifestPath: SELFTEST_MANIFEST_PATH,
        log: (s) => lines.push(s),
      });
      const kinds = r.defects.map((x) => x.kind).sort();
      pass =
        expect(r.exitCode === 1, `the cross-arm two-fault run exits 1 (got ${r.exitCode})`) &&
        expect(r.defects.length === 2, `EXACTLY the two injected faults are reported (got ${r.defects.length}: ${kinds.join(", ")})`) &&
        expect(
          r.defects.some((x) => x.kind === "pyapi06-absent-accepted" && x.arm === "pyapi06"),
          "the HTTP fault is in the table",
        ) &&
        expect(
          r.defects.some((x) => x.kind === "mt5-ipc-timeout" && x.arm === "mt5"),
          "the ssh fault is in the table too — the run did not stop at the first, and it did not stop at the first TRANSPORT either",
        ) &&
        expect(r.armsExecuted === 5, `all five arms still ran (got ${r.armsExecuted})`) &&
        expect(
          lines.some((l) => l.startsWith("arms: 5/5/0")),
          `the log still prints "arms: 5/5/0" under two faults (got ${JSON.stringify(lines.find((l) => l.startsWith("arms: ")))})`,
        ) &&
        expect(
          new Set(r.defects.map((x) => x.remedy)).size === 2,
          "and the two rows carry two DIFFERENT remedies — two outages, two instructions",
        ) &&
        pass;
    }
  }

  // -------------------------------------------------------------------------
  scenario("a narrowed --arm run exits 2 even when it is GREEN");
  // -------------------------------------------------------------------------
  {
    if (!green.ok) {
      pass = expect(false, green.reason) && pass;
    } else {
      const saved = {
        ANALYTICS_BASE_URL: process.env.ANALYTICS_BASE_URL,
        ANALYTICS_SERVICE_KEY: process.env.ANALYTICS_SERVICE_KEY,
      };
      setSeamsFactoryForTests(() => createSeams({ fetchImpl: fixtureFetch(green.data, SELFTEST_ENV) }));
      try {
        process.env.ANALYTICS_BASE_URL = SELFTEST_ENV.ANALYTICS_BASE_URL;
        process.env.ANALYTICS_SERVICE_KEY = SELFTEST_ENV.ANALYTICS_SERVICE_KEY;
        const code = await main(["--arm", "pyapi06"]);
        pass =
          expect(code === 2, `a GREEN narrowed run returns 2, never 0 (got ${code})`) &&
          pass;
      } finally {
        setSeamsFactoryForTests(null);
        for (const [k, v] of Object.entries(saved)) {
          if (v === undefined) delete process.env[k];
          else process.env[k] = v;
        }
      }
    }
  }

  // -------------------------------------------------------------------------
  scenario("a PUBLIC IDENTIFIER survives the log while a SHORT secret is still redacted (WINDOWS 37)");
  // -------------------------------------------------------------------------
  {
    const fx = loadFixtureText("mt5", "no-probe-line.txt");
    if (!fx.ok) {
      pass = expect(false, fx.reason) && pass;
    } else {
      // The REAL production values, not the deliberately-unlike ones the rest
      // of the self-test uses — the point is that the live shape now reads.
      // The token is SHORT on purpose: it proves the fix is an allowlist and
      // not a length floor, which would have been fail-open.
      const SHORT_SECRET = "hunter2";
      const env = {
        ...SELFTEST_ENV,
        RAILWAY_MT5_SERVICE: "mt5-gateway",
        RAILWAY_ENVIRONMENT: "production",
        RAILWAY_API_TOKEN: SHORT_SECRET,
      };
      const seams = createSeams({
        sshRunner: fixtureSsh({
          stdout: fx.data,
          status: 255,
          stderr: `the mt5-gateway relay refused the production session (token ${SHORT_SECRET})`,
        }),
      });
      const r = await runProber({ arms: [MT5_MOD.ARM], env, seams, armsFloor: 1, log: quiet });
      const d = r.defects[0] || {};
      const detail = String(d.detail);
      pass =
        expect(d.kind === "mt5-ssh-transport", `the transport defect still fires (got ${d.kind})`) &&
        expect(
          detail.includes("mt5-gateway"),
          `the SERVICE NAME survives, so the row is readable (${JSON.stringify(detail)})`,
        ) &&
        expect(
          detail.includes("production"),
          "the ENVIRONMENT name survives too — both are public identifiers, in the workflow file",
        ) &&
        expect(
          detail.includes(SHORT_SECRET) === false,
          "and the SHORT secret is STILL redacted — the allowlist is by NAME, never by length",
        ) &&
        expect(
          NON_SECRET_ENV.includes("RAILWAY_API_TOKEN") === false,
          "the token's name is not on the allowlist, which is why it was redacted",
        ) &&
        pass;
    }
  }

  // -------------------------------------------------------------------------
  scenario("two responses in ONE run's window is measure-fail, not a verdict (review WR-01)");
  // -------------------------------------------------------------------------
  {
    const fx = loadFixture("cron-obs", "ambiguous-window.json");
    if (!fx.ok) {
      pass = expect(false, fx.reason) && pass;
    } else {
      const seams = createSeams({
        sqlRunner: fixtureSql({ cronObs: fx.data, ttl: fx.data.ttl }),
        // The fixture's runs are dated; without pinning the clock they fall
        // outside the scan window and the arm judges nothing.
        clock: () => new Date(fx.data.now),
      });
      const r = await runProber({
        arms: [CRON_OBS_MOD.ARM],
        env: { ...SELFTEST_ENV },
        seams,
        armsFloor: 1,
        log: quiet,
      });
      const mf = r.defects.filter((d) => d.kind === "measure-fail");
      pass =
        expect(mf.length === 1, `the ambiguous run yields exactly ONE measure-fail (got ${mf.length})`) &&
        expect(
          String(mf[0].subject).includes("901003"),
          `and it names the ambiguous run (${mf[0].subject})`,
        ) &&
        // THE LOAD-BEARING LEG: the 500 in that window must NOT be reported as
        // match_engine_cron's answer, and the 200 must NOT buy it a pass. Before
        // the fence, the loop judged each row independently.
        expect(
          noDefectOfKind(r.defects, ["cron-non-2xx", "cron-no-observation", "cron-transport-error"]),
          "and NO verdict is issued about that run — neither the foreign 500 nor the 200 is attributed to it",
        ) &&
        pass;
    }
  }

  // -------------------------------------------------------------------------
  scenario(
    "the prober's own contact write (D-02): unconditional on green/red/all-blocked, invisible to the absurdity floor, and its OWN failure reddens the run",
  );
  // -------------------------------------------------------------------------
  {
    // A spy over fixtureSql that records every query string it saw, so this
    // scenario can assert against CONTACT_INSERT_SQL — the SAME string the
    // prober ships — rather than a retyped copy.
    const spySqlRunner = (data) => {
      const inner = fixtureSql(data);
      const runner = (query, opts) => {
        runner.seen.push(String(query));
        return inner(query, opts);
      };
      runner.seen = [];
      return runner;
    };
    const contactQueriesOf = (runner) => runner.seen.filter((q) => q.includes("INSERT INTO public.cron_runs"));

    // ---- (a) GREEN: all five arms green -> exactly one contact write, ------
    //          status 'ok', and the run still exits 0. ----------------------
    {
      const pyapi06 = loadFixture("pyapi06", "ok.json");
      const cronObs = loadFixture("cron-obs", "ok.json");
      const cronJob = loadFixture("cron-drift", "prod-ok.json");
      const mt5 = loadFixtureText("mt5", "ok.txt");
      const bad = [pyapi06, cronObs, cronJob, mt5].find((x) => !x.ok);
      if (bad) {
        pass = expect(false, bad.reason) && pass;
      } else {
        const sqlRunner = spySqlRunner({ cronObs: cronObs.data, ttl: cronObs.data.ttl, cronJobRows: cronJob.data });
        const seams = createSeams({
          fetchImpl: fixtureFetch(pyapi06.data, SELFTEST_ENV),
          sqlRunner,
          sshRunner: fixtureSsh({ stdout: mt5.data }),
          clock: () => new Date(cronObs.data.now),
        });
        const lines = [];
        const r = await runProber({
          arms: ARMS,
          env: { ...SELFTEST_ENV },
          seams,
          manifestPath: SELFTEST_MANIFEST_PATH,
          log: (s) => lines.push(s),
        });
        const contactQueries = contactQueriesOf(sqlRunner);
        pass =
          expect(r.exitCode === 0, `an all-green five-arm run with a working contact write still exits 0 (got ${r.exitCode}; defects ${JSON.stringify(r.defects)})`) &&
          expect(r.defects.length === 0, `ZERO defects on the green run (got ${r.defects.length})`) &&
          expect(contactQueries.length === 1, `exactly ONE contact write was issued (got ${contactQueries.length})`) &&
          expect(
            contactQueries[0] === contactInsertSql("ok", "other"),
            "and it carries the 'ok' status literal on a defect-free run — byte-identical to CONTACT_INSERT_SQL, the SAME string the prober ships",
          ) &&
          expect(lines.includes("contact: recorded"), "the report prints 'contact: recorded'") &&
          pass;
      }
    }

    // ---- (b) RED: a real arm defect -> the contact write STILL happens, ----
    //          and its status literal flips to 'error'. -----------------------
    {
      const py = loadFixture("pyapi06", "absent-200.json");
      const cronObs = loadFixture("cron-obs", "ok.json");
      const cronJob = loadFixture("cron-drift", "prod-ok.json");
      const mt5 = loadFixtureText("mt5", "ok.txt");
      const bad = [py, cronObs, cronJob, mt5].find((x) => !x.ok);
      if (bad) {
        pass = expect(false, bad.reason) && pass;
      } else {
        const sqlRunner = spySqlRunner({ cronObs: cronObs.data, ttl: cronObs.data.ttl, cronJobRows: cronJob.data });
        const seams = createSeams({
          fetchImpl: fixtureFetch(py.data, SELFTEST_ENV),
          sqlRunner,
          sshRunner: fixtureSsh({ stdout: mt5.data }),
          clock: () => new Date(cronObs.data.now),
        });
        const lines = [];
        const r = await runProber({
          arms: ARMS,
          env: { ...SELFTEST_ENV },
          seams,
          manifestPath: SELFTEST_MANIFEST_PATH,
          log: (s) => lines.push(s),
        });
        const contactQueries = contactQueriesOf(sqlRunner);
        pass =
          expect(r.exitCode === 1, `a run carrying a real arm defect still exits 1 (got ${r.exitCode})`) &&
          expect(contactQueries.length === 1, `the contact write STILL happened on a red run (got ${contactQueries.length})`) &&
          expect(
            contactQueries[0] === contactInsertSql("error", "other"),
            "and it carries the 'error' status literal — the row records that the prober RAN, not that production is healthy",
          ) &&
          expect(lines.includes("contact: recorded"), "the report still prints 'contact: recorded'") &&
          pass;
      }
    }

    // ---- (c) THE CALIBRATION: every arm credential-blocked -> the contact --
    //          write STILL happens, and — the regression this scenario -------
    //          exists for — the run must NOT report absurdity. ---------------
    {
      const sqlRunner = spySqlRunner({});
      const seams = createSeams({ sqlRunner });
      const lines = [];
      const r = await runProber({
        arms: ARMS,
        env: {}, // every required credential name absent -> every arm blocked
        seams,
        manifestPath: SELFTEST_MANIFEST_PATH,
        log: (s) => lines.push(s),
      });
      const contactQueries = contactQueriesOf(sqlRunner);
      pass =
        expect(
          r.armsExecuted === 0 && r.armsBlocked === 5,
          `every arm is credential-blocked and none executed (executed ${r.armsExecuted}, blocked ${r.armsBlocked})`,
        ) &&
        expect(contactQueries.length === 1, `the contact write STILL happened with every arm blocked (got ${contactQueries.length})`) &&
        expect(
          noDefectOfKind(r.defects, ["absurdity"]),
          "⛔ THE CALIBRATION: a credential outage must never read as the INSTRUMENT being broken — " +
            "absurdityViolations fires on armsExecuted===0 && seamInvocations>0, so a contact write " +
            "counted INSIDE the arm delta would turn this exact state into a false MEASURE_FAIL",
        ) &&
        pass;
    }

    // ---- (d) the contact write's OWN failure reddens the run, by name, ------
    //          across all three measure-fail shapes it can take. -------------
    for (const [label, contactCfg] of Object.entries({
      "psql could not run": { measureFail: "psql not found on PATH" },
      "psql exited non-zero": { status: 1, stderr: "permission denied for table cron_runs" },
      "zero rows returned": { rows: 0 },
    })) {
      const sqlRunner = spySqlRunner({ contact: contactCfg });
      const seams = createSeams({ sqlRunner });
      const lines = [];
      const r = await runProber({
        arms: [],
        env: {},
        seams,
        armsFloor: 0,
        recordContact: true, // arms is [] here, deliberately, to isolate this leg
        manifestPath: SELFTEST_MANIFEST_PATH,
        log: (s) => lines.push(s),
      });
      const mf = r.defects.filter((d) => d.kind === "measure-fail" && d.arm === "record-contact");
      pass =
        expect(r.exitCode === 1, `a contact write that fails (${label}) makes the run exit 1 (got ${r.exitCode})`) &&
        expect(
          mf.length === 1,
          `exactly one measure-fail defect names record-contact (${label}; got ${r.defects.map((d) => `${d.kind}/${d.arm}`).join(", ") || "none"})`,
        ) &&
        expect(lines.includes("contact: NOT RECORDED"), `the report says the contact was NOT recorded (${label})`) &&
        pass;
    }
  }

  console.log("");
  pass =
    expect(
      printed === SELF_TEST_SCENARIOS,
      `the counted scenario set is complete: ${printed} header(s) printed, SELF_TEST_SCENARIOS is ${SELF_TEST_SCENARIOS}`,
    ) && pass;

  console.log("");
  if (pass) {
    console.log(
      `=== SELF-TEST PASSED: ${SELF_TEST_SCENARIOS}/${SELF_TEST_SCENARIOS} scenarios, every arm's kinds fired on their own fixtures and nowhere else ===`,
    );
    return 0;
  }
  console.error("=== SELF-TEST FAILED ===");
  return 1;
}

// ---------------------------------------------------------------------------
// --capture-manifest: produce the cron oracle FROM PROD, read-only
// ---------------------------------------------------------------------------

/**
 * Capture `cron.job` into a manifest file.
 *
 * ⛔ EVERY REFUSAL BELOW WRITES NOTHING, and the count is deliberately not
 * restated in prose — it has moved twice:
 *
 *   3 — no `--out` path. The destination is REQUIRED and is never defaulted to
 *       `MANIFEST_PATH`, so a capture is always a reviewed file MOVE rather
 *       than a script silently rewriting the oracle it is judged against.
 *   3 — the database has no `COMMENT ON DATABASE` marker, or the read failed.
 *       An unlabelled database is one whose identity was never established;
 *       `current_database()` is `postgres` on every Supabase project.
 *   3 — a `cron.job` record the parser could not read. An oracle captured from
 *       a reading with a hole in it would record the hole as the standard, and
 *       the missing row would then be judged against nothing forever. This is
 *       a 3 rather than a 1 on purpose: hygiene never ran, so the two refusals
 *       must stay distinguishable by exit code alone.
 *   3 — the reading's record count disagrees with `count(*) OVER ()`. A record
 *       separator inside a command splits one row into two, and a truncated
 *       read loses whole rows; either way the oracle would record a phantom
 *       job, or the absence of a real one, as the standard forever (CR-R1-03).
 *   3 — a row that could not be JUDGED AT ALL: `hygieneViolations` throws on an
 *       absent functions snapshot and on a command that is not a string. This
 *       used to be UNGUARDED, so the throw unwound to `main`'s catch and left
 *       `code` at its initialiser 3 by accident rather than by decision
 *       (IN-R1-02). A 3 rather than a 1 for the same reason as the row above:
 *       hygiene did not run, so the two must stay distinguishable.
 *   3 — a `jobid` that is not an integer. `JSON.stringify(NaN)` is `null`, and
 *       an oracle recording `"jobid": null` hands the next reader a null as if
 *       it were the captured truth.
 *   1 — ANY row fails ANY rule in `HYGIENE_RULE_IDS`. This is what makes the
 *       manifest an oracle of the ACHIEVABLE configuration rather than a
 *       photograph of whatever PROD has: it CANNOT be captured into a state
 *       that carries a credential. The refusal prints the jobname and the rule
 *       ids, never the offending text.
 *
 * ⛔ 1 IS "HYGIENE RAN AND FOUND SOMETHING"; 3 IS "NOTHING WAS MEASURED". That
 * partition is the whole information content of the exit code, and it is why
 * every refusal above is a 3 rather than a convenient 1.
 *
 * The command TEXT is written on success precisely because every row passed
 * those rules. A reviewer may still withhold any row to sha-only afterwards
 * — see the withhold procedure at the top of `arms/cron-drift.mjs`.
 *
 * @returns {Promise<number>} the CLI exit code (0 captured / 1 refused on hygiene / 3 refused on usage, an unidentified database, or an unreadable cron.job record)
 */
export async function captureManifest({ seams, outPath, log = (s) => console.log(s), functionsDir }) {
  if (!outPath) {
    log("ERROR: --capture-manifest requires --out <path>. The destination is never defaulted to the committed oracle — a capture is a reviewed file move.");
    return 3;
  }

  const markerRes = await seams.sql("cron-drift", CRON_DRIFT_MOD.DB_MARKER_SQL);
  if (markerRes.measureFail) {
    log(`ERROR: the database marker could not be read: ${markerRes.measureFail}. Nothing was written.`);
    return 3;
  }
  const marker = String(markerRes.stdout || "").trim();
  if (marker.length === 0) {
    log("ERROR: the database has no COMMENT ON DATABASE marker, so which database this capture came from cannot be established. Re-set the marker before capturing. Nothing was written.");
    return 3;
  }

  const res = await seams.sql("cron-drift", CRON_DRIFT_MOD.CRON_JOB_SQL, CRON_DRIFT_MOD.CRON_JOB_SEPARATORS);
  if (res.measureFail) {
    log(`ERROR: cron.job could not be read: ${res.measureFail}. Nothing was written.`);
    return 3;
  }
  const { rows, malformed, countMismatch } = CRON_DRIFT_MOD.parseCronJobRows(res.stdout);
  if (malformed.length > 0) {
    // ⛔ BEFORE the hygiene loop, and deliberately: a record that could not be
    // parsed was never handed to the hygiene rules, so a capture that proceeded
    // would be certifying text nobody read. The counts are printed; the record
    // text never is.
    log(
      `REFUSED: ${malformed.length} cron.job record(s) could not be parsed (field counts: ${malformed.map((m) => m.fields).join(", ")}; ${CRON_DRIFT_MOD.CRON_JOB_COLUMNS.length} are required), so this reading has a hole in it and cannot become the oracle. Nothing was written.`,
    );
    log("Read the affected command by hand — a record separator (0x1E) inside a cron.job command splits it in two — then capture again.");
    return 3;
  }
  if (countMismatch !== null) {
    // ⛔ THE SECOND, INDEPENDENT REFUSAL (164.8.5-REVIEW-R1 CR-R1-03). The width
    // guard above reads FRAGMENTS and cannot tell a fabricated row from a real
    // one; `count(*) OVER ()` is the database's own answer, computed before any
    // separator was chosen. An oracle captured from a reading whose row count
    // cannot be confirmed would record a phantom job — or the absence of a real
    // one — as the standard, forever.
    log(`REFUSED: ${countMismatch} Nothing was written.`);
    log("Read cron.job by hand (SELECT jobid, jobname FROM cron.job ORDER BY jobid), fix the command carrying the separator, then capture again.");
    return 3;
  }

  // ⛔ THE HYGIENE LOOP IS WRAPPED, THE WAY `compareManifest`'s `judgeRow`
  // ALREADY IS (164.8.5-REVIEW-R1 IN-R1-02). `hygieneViolations` throws on an
  // absent `functionsDir` and on a command that is not a string. Neither was
  // caught here, so the throw unwound to `main`'s catch, which leaves `code` at
  // its initialiser 3 — the value this function's own docstring assigns to
  // three DIFFERENT refusals. Nothing is written either way, so it was
  // fail-safe; what it cost was the exit code's meaning, which is the only
  // thing a caller reading it can use.
  //
  // ⭐ AND A ROW NOBODY COULD JUDGE REFUSES THE CAPTURE. That is the same
  // invariant as CR-R1-02 on the comparison side: an unjudged row is not a
  // clean one, and an oracle is exactly the artefact that must not record one
  // as if it were.
  //
  // ⛔ AND IT ROUTES THROUGH `splitHygiene`, THE WAY `compareManifest` ALWAYS
  // HAS (164.8.5-REVIEW-R2 WR-R2-04). This loop used to test `v.length > 0` and
  // put EVERYTHING in `dirty`. MEASURED 2026-09-11 on a row whose `DO` nesting
  // exceeds `MAX_DOLLAR_DEPTH`:
  //
  //   captureManifest exit code: 1
  //     REFUSED: 1 cron.job row(s) fail secret hygiene …
  //       match_engine_cron: [command-unjudgeable] [vault-absent]
  //     Rotate the exposed secret, re-schedule that job onto a
  //     vault.decrypted_secrets body, then capture again.
  //
  // Nothing was found; the lexer gave up. The operator was told to rotate a key
  // and the caller read `1` — breaking the partition this function's own
  // docstring calls "the whole information content of the exit code", for every
  // `UNJUDGEABLE_RULE_IDS` member. `splitHygiene` exists precisely because
  // "reporting a parse failure under a rotation remedy would send an operator
  // to rotate a key on no evidence".
  //
  // ⚠️ A ROW CARRYING BOTH goes to `unjudged` — an unread span is the stronger
  // statement, and 3 is the honest code — but its sentence still NAMES every
  // credential rule that fired beside the refusal, so nothing is lost. That is
  // the same additive rule the arm applies to `jobname-absent` and
  // `command-unjudgeable`.
  const dirty = [];
  const unjudged = [];
  for (const r of rows) {
    let v;
    try {
      v = CRON_DRIFT_MOD.hygieneViolations(r.jobname, r.command, { functionsDir });
    } catch (err) {
      // ⛔ THE THROW CARRIES WHAT IT DID MEASURE. `hygieneViolations` attaches
      // `partialViolations` when the snapshot refusal fires AFTER other rules
      // have already found something (see its derivation in the arm). Without
      // this the credential on the refused row is simply gone from the
      // operator's screen, which is the substitutive shape this phase keeps
      // finding.
      const partial = CRON_DRIFT_MOD.splitHygiene(
        Array.isArray(err && err.partialViolations) ? err.partialViolations : [],
      ).credential.map((x) => x.slice(0, x.indexOf("]") + 1));
      const why = err && err.message ? err.message : String(err);
      unjudged.push({
        jobname: r.jobname,
        reason: partial.length > 0 ? `${why} ⚠️ ${partial.join(" ")} fired BEFORE the refusal, and those findings are REAL.` : why,
      });
      continue;
    }
    const { credential, unjudgeable } = CRON_DRIFT_MOD.splitHygiene(v);
    const ids = (list) => list.map((x) => x.slice(0, x.indexOf("]") + 1));
    if (unjudgeable.length > 0) {
      unjudged.push({
        jobname: r.jobname,
        reason: `${ids(unjudgeable).join(" ")}${credential.length > 0 ? ` — and ${ids(credential).join(" ")} fired BESIDE the refusal on the spans that WERE read` : ""}`,
      });
    } else if (credential.length > 0) {
      dirty.push({ jobname: r.jobname, rules: ids(credential) });
    }
  }
  // ⛔ BOTH LISTS ARE PRINTED, ALWAYS, AND ONLY THE EXIT CODE IS EXCLUSIVE. The
  // `unjudged` branch used to `return 3` before the `dirty` block ran, so ONE
  // row nobody could judge hid EVERY credential found on every OTHER row —
  // a substitutive refusal at the report level, and the same class as CR-R2-01.
  // The exit code still partitions (3 beats 1: "nothing was measured" is the
  // stronger statement about this reading), but no finding is withheld to make
  // that partition.
  if (dirty.length > 0) {
    log(`REFUSED: ${dirty.length} cron.job row(s) fail secret hygiene, so this configuration cannot become the oracle. Nothing was written.`);
    for (const d of dirty) log(`  ${d.jobname}: ${d.rules.join(" ")}`);
    log("Rotate the exposed secret, re-schedule that job onto a vault.decrypted_secrets body, then capture again.");
  }
  if (unjudged.length > 0) {
    log(
      `REFUSED: ${unjudged.length} cron.job row(s) could not be JUDGED at all, so this configuration cannot become the oracle. An unjudged row is not a clean one. Nothing was written.`,
    );
    for (const u of unjudged) log(`  ${u.jobname}: ${u.reason}`);
    // 3, not 1: hygiene did not RUN on these rows, so this refusal must stay
    // distinguishable by exit code from "hygiene ran and found a credential".
    // ⚠️ When BOTH are non-empty the 3 wins and the rotation remedy above has
    // ALREADY been printed, so the operator loses nothing by the ordering.
    return 3;
  }
  if (dirty.length > 0) return 1;

  // ⛔ AN UNPARSABLE `jobid` IS REFUSED, NEVER SERIALISED AS `null`
  // (164.8.5-REVIEW-R1). `Number.parseInt("", 10)` and `parseInt("x", 10)` are
  // `NaN`, and `JSON.stringify` writes `NaN` as `null` — so an oracle would
  // have recorded `"jobid": null` for a row whose id could not be read, and the
  // NEXT reader of that manifest would take the null as the captured truth.
  // `jobid` is not compared by `compareManifest` (its absence from
  // COMPARED_ROW_STRINGS is a recorded decision), but it IS printed beside
  // every drift line so an operator can run `WHERE jobid = …`, which is exactly
  // the use a null defeats.
  // ⛔ `/^\d+$/`, NOT `Number.isInteger(parseInt(...))` (164.8.5-REVIEW-R2
  // IN-R2-02). `Number.parseInt("12abc", 10)` is `12` — parseInt STOPS at the
  // first non-digit — and `Number.isInteger(12)` is `true`, so a jobid of
  // `12abc` passed this guard and was captured as `12`. The guard's own
  // sentence says "a jobid that is not an integer"; it was weaker than it read.
  // Harmless against a real `int` column, and the point of a totality guard is
  // that it does not depend on that.
  const badJobids = rows.filter((r) => !/^\d+$/.test(String(r.jobid).trim()));
  if (badJobids.length > 0) {
    log(
      `REFUSED: ${badJobids.length} cron.job row(s) carry a jobid that is not an integer (${badJobids.map((r) => r.jobname).join(", ")}), which JSON.stringify would have written into the oracle as null. Nothing was written.`,
    );
    return 3;
  }

  const capturedAt = seams.now().toISOString();
  const jobs = rows
    .map((r) => ({
      jobid: Number.parseInt(String(r.jobid).trim(), 10),
      jobname: r.jobname,
      schedule: r.schedule,
      active: r.active,
      database: r.database,
      username: r.username,
      command_sha256: CRON_DRIFT_MOD.sha256Hex(CRON_DRIFT_MOD.normalizeCommand(r.command)),
      command: CRON_DRIFT_MOD.normalizeCommand(r.command),
    }))
    .sort((a, b) => (a.jobname < b.jobname ? -1 : a.jobname > b.jobname ? 1 : 0));

  writeFileSync(
    outPath,
    `${JSON.stringify(
      {
        schema_version: CRON_DRIFT_MOD.MANIFEST_SCHEMA_VERSION,
        normalization: CRON_DRIFT_MOD.NORMALIZATION,
        captured_at: capturedAt,
        database_marker: marker,
        jobs,
      },
      null,
      2,
    )}\n`,
    "utf8",
  );

  log(`captured ${jobs.length} job(s) from database "${marker}" at ${capturedAt}`);
  for (const j of jobs) {
    log(`  ${j.jobname} ${j.schedule} active=${j.active} sha ${j.command_sha256.slice(0, 12)}`);
  }
  return 0;
}

// ---------------------------------------------------------------------------
// --preflight-repoint: ABORT non-zero WITHOUT WRITING on a live-vs-manifest
// mismatch (phase 164.5.1 plan 04, criterion 3).
// ---------------------------------------------------------------------------

/**
 * Read PROD `cron.job`, compare it against the committed manifest with the
 * SAME `compareManifest` the live `cron-drift` arm calls, and ABORT non-zero
 * on a mismatch. This is the gate the Wave B runbook session runs BEFORE the
 * live `cron.schedule` — without it, the operator's only check that PROD is
 * where the manifest says it is would be a human reading two strings.
 *
 * ⛔ IT INTRODUCES NO SECOND NOTION OF DRIFT. It consumes
 * `CRON_DRIFT_MOD.CRON_JOB_SQL`, `parseCronJobRows` and `compareManifest`
 * unchanged — the SAME normalization, the SAME `command_sha256` logic, the
 * SAME hygiene rules the live arm and `captureManifest` already use. Nothing
 * here re-derives what "matches" means.
 *
 * ⛔ EVERY REFUSAL BELOW WRITES NOTHING — this verb has NO `writeFileSync`,
 * `appendFileSync` or `mkdirSync` call anywhere in its body, asserted from the
 * module source by the self-test scenario beside it. Mirroring
 * `captureManifest`'s own partition:
 *
 *   3 — no `manifestPath` (absent, non-existent file, or unparsable JSON). A
 *       pre-flight that cannot read its oracle measured nothing.
 *   3 — the database has no `COMMENT ON DATABASE` marker, or the read failed.
 *       An unlabelled database is one whose identity was never established;
 *       `current_database()` is `postgres` on every Supabase project.
 *   3 — a `cron.job` record the parser could not read, or whose count
 *       disagrees with `count(*) OVER ()` — the SAME two refusals
 *       `captureManifest` applies to the same reading, for the same reason:
 *       an incomplete reading is not something to compare through.
 *   1 — `compareManifest` ran and reported ANY defect (drift, a credential in
 *       either side's command, an unjudgeable row, a bumped schema/normalization,
 *       …). The comparison RAN; it found something.
 *   0 — `compareManifest` ran and reported NOTHING. Safe to proceed.
 *
 * ⛔ 1 IS "THE COMPARISON RAN AND FOUND SOMETHING"; 3 IS "NOTHING WAS
 * MEASURED". Same partition as `captureManifest`, same reason: the two must
 * stay distinguishable by exit code alone, or a "nothing was measured" state
 * could be mistaken for a passing gate.
 *
 * ⛔ NEVER PRINTS A DEFECT'S COMMAND TEXT. Only `kind`, `subject` and the
 * per-kind remedy from `CRON_DRIFT_MOD.REMEDIES` reach the log — this mirrors
 * `captureManifest`'s own rule, and these logs land in a PUBLIC Actions log.
 *
 * @param {object} args
 * @param {object} args.seams        the I/O seams (see `createSeams`)
 * @param {string} [args.manifestPath] the committed oracle to read. NOT
 *        defaulted here — unlike `--capture-manifest --out`, the CLI DOES
 *        default this to `CRON_DRIFT_MOD.MANIFEST_PATH`, because this verb
 *        only ever READS the oracle and never rewrites it, so defaulting
 *        carries none of the "silent overwrite" risk a capture default would.
 * @param {string} [args.functionsDir] the committed function snapshot
 *        `vault-absent` resolves callables against; defaults to
 *        `CRON_DRIFT_MOD.FUNCTIONS_DIR`.
 * @param {(s: string) => void} [args.log]
 * @returns {Promise<number>} the CLI exit code (0 matches / 1 comparison found a
 *   defect / 3 nothing was measured)
 */
export async function preflightCronRepoint({ seams, manifestPath, functionsDir, log = (s) => console.log(s) }) {
  // (1) THE ORACLE, FIRST — unlike the live arm, which reads it LAST so a bad
  // oracle never silences the PROD-side credential scan. This verb has no
  // credential scan of its own to protect: it is a single yes/no gate, so
  // refusing immediately on an unreadable oracle is the more honest order.
  if (!manifestPath) {
    log("ERROR: preflightCronRepoint requires a manifestPath (--preflight-repoint defaults it to CRON_DRIFT_MOD.MANIFEST_PATH). Nothing was written.");
    return 3;
  }
  if (!existsSync(manifestPath)) {
    log(`ERROR: the cron manifest at ${manifestPath} does not exist. Nothing was written.`);
    return 3;
  }
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  } catch (err) {
    log(`ERROR: the cron manifest at ${manifestPath} could not be parsed as JSON: ${err && err.message ? err.message : String(err)}. Nothing was written.`);
    return 3;
  }

  // (2) WHICH DATABASE AM I ON? current_database() is `postgres` on every
  // Supabase project and proves nothing; the hand-set COMMENT ON DATABASE
  // marker is the only identification that exists. LOG THE MARKER on
  // success — the operator records its OUTPUT, never its text.
  const markerRes = await seams.sql("cron-drift", CRON_DRIFT_MOD.DB_MARKER_SQL);
  if (markerRes.measureFail) {
    log(`ERROR: the database marker could not be read: ${markerRes.measureFail}. Nothing was written.`);
    return 3;
  }
  const marker = String(markerRes.stdout || "").trim();
  if (marker.length === 0) {
    log(
      "ERROR: the database has no COMMENT ON DATABASE marker, so which database this reading came from was never established. current_database() is `postgres` on every Supabase project and proves nothing. Nothing was written.",
    );
    return 3;
  }
  log(`preflight-repoint: database marker = ${marker}`);

  // (3) All rows of cron.job, with the same separators a multi-line command
  // survives, and the SAME two completeness refusals `captureManifest` uses.
  const res = await seams.sql("cron-drift", CRON_DRIFT_MOD.CRON_JOB_SQL, CRON_DRIFT_MOD.CRON_JOB_SEPARATORS);
  if (res.measureFail) {
    log(`ERROR: cron.job could not be read: ${res.measureFail}. Nothing was written.`);
    return 3;
  }
  const { rows, malformed, countMismatch } = CRON_DRIFT_MOD.parseCronJobRows(res.stdout);
  if (malformed.length > 0) {
    log(
      `ERROR: ${malformed.length} cron.job record(s) could not be parsed (field counts: ${malformed.map((m) => m.fields).join(", ")}; ${CRON_DRIFT_MOD.CRON_JOB_COLUMNS.length} are required), so this reading has a hole in it. Nothing was written.`,
    );
    return 3;
  }
  if (countMismatch !== null) {
    log(`ERROR: ${countMismatch} Nothing was written.`);
    return 3;
  }

  // (4) Compare — the SAME function the live cron-drift arm calls, no second
  // notion of drift.
  const { defects } = CRON_DRIFT_MOD.compareManifest(manifest, rows, {
    liveMarker: marker,
    manifestPath,
    functionsDir: functionsDir || CRON_DRIFT_MOD.FUNCTIONS_DIR,
  });

  if (defects.length > 0) {
    log(
      `ABORT: ${defects.length} defect(s) between PROD cron.job and the committed manifest at ${manifestPath} — the repoint session must NOT proceed.`,
    );
    for (const d of defects) {
      const remedy = CRON_DRIFT_MOD.REMEDIES[d.kind];
      log(`  ${d.kind} ${d.subject || "-"}${remedy ? ` — remedy: ${remedy}` : ""}`);
    }
    return 1;
  }

  // (5) There is no step 5 — no filesystem WRITE of any kind anywhere above
  // (see this function's own docstring for the three call names the self-test
  // scenario scans for). ⚠️ Those names are still avoided HERE only as a
  // reading convenience: since 164.5.1-REVIEW IN-04 the scenario strips
  // comments before scanning, so naming one in a comment no longer reddens
  // the gate — only a call in CODE does.
  log(`preflight-repoint: PROD cron.job matches the committed manifest (${rows.length} row(s)). Safe to proceed.`);
  return 0;
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

/**
 * The seams factory `main` uses. Overridable ONLY by `--self-test` scenario 13,
 * which needs `main`'s own argument parsing and exit-code mapping under test
 * without touching the network. The CLI never calls the setter.
 */
const liveSeams = () =>
  createSeams({
    fetchImpl: realFetch,
    // `process.env` is read HERE, at factory-call time, and nowhere else in this
    // file's arm/seam layer — so a self-test scenario can still hold the whole
    // environment in its hand.
    sqlRunner: realSqlRunner(process.env),
    sshRunner: realSshRunner(process.env),
  });

let seamsFactory = liveSeams;

export function setSeamsFactoryForTests(factory) {
  seamsFactory = factory || liveSeams;
}

export async function main(argv) {
  let onlyArm = null;
  let wantCapture = false;
  let outPath = null;
  let wantPreflight = false;
  let manifestArg = null;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--self-test") return selfTest();
    else if (arg === "--arm") {
      onlyArm = argv[++i];
      if (!onlyArm) {
        console.error("ERROR: --arm needs an arm name");
        return 3;
      }
    } else if (arg === "--capture-manifest") {
      wantCapture = true;
    } else if (arg === "--out") {
      outPath = argv[++i];
      if (!outPath) {
        console.error("ERROR: --out needs a path");
        return 3;
      }
    } else if (arg === "--preflight-repoint") {
      wantPreflight = true;
    } else if (arg === "--manifest") {
      manifestArg = argv[++i];
      if (!manifestArg) {
        console.error("ERROR: --manifest needs a path");
        return 3;
      }
    } else {
      console.error(`ERROR: unknown argument ${JSON.stringify(arg)}`);
      console.error(
        "Usage: node scripts/prod-prober/run.mjs [--self-test] [--arm <name>] [--capture-manifest --out <path>] [--preflight-repoint [--manifest <path>]]",
      );
      return 3;
    }
  }

  if (wantCapture && wantPreflight) {
    // ⛔ MUTUALLY EXCLUSIVE, REFUSED RATHER THAN GUESSED. One flag WRITES the
    // oracle, the other only ever READS it — running both in one invocation
    // is an ambiguous request, not two independent operations to sequence.
    console.error(
      "ERROR: --capture-manifest and --preflight-repoint are mutually exclusive (one writes the oracle, the other only reads it). Nothing was written.",
    );
    return 3;
  }

  // ⛔ A FLAG THAT DOES NOT APPLY TO THE SELECTED VERB IS REFUSED, NEVER
  // SILENTLY DROPPED. `--arm x --preflight-repoint` used to run the gate and
  // throw `onlyArm` away; `--capture-manifest --out p --manifest q` used to
  // accept and ignore `--manifest`. Both leave the operator believing they
  // scoped an invocation that was never scoped — the same "ambiguous request,
  // not two independent operations" shape the pair above refuses.
  if (manifestArg !== null && !wantPreflight) {
    console.error("ERROR: --manifest only applies to --preflight-repoint (the verb that READS the oracle). Nothing was written.");
    return 3;
  }
  if (outPath !== null && !wantCapture) {
    console.error("ERROR: --out only applies to --capture-manifest (the verb that WRITES the oracle artifact). Nothing was written.");
    return 3;
  }
  if (onlyArm !== null && (wantCapture || wantPreflight)) {
    console.error("ERROR: --arm narrows the live prober run only; it does not apply to --capture-manifest or --preflight-repoint. Nothing was written.");
    return 3;
  }

  if (wantCapture) {
    // ⛔ Refuses without --out, and never defaults to MANIFEST_PATH: the
    // capture writes an ARTIFACT a human reviews and moves into place.
    return captureManifest({ seams: seamsFactory(), outPath, log: (s) => console.log(s) });
  }

  if (wantPreflight) {
    // ⚠️ UNLIKE --capture-manifest --out, DEFAULTING IS CORRECT HERE: this verb
    // only ever READS the committed oracle and never rewrites it, so a default
    // destination carries none of the "silent overwrite" risk a capture
    // default would.
    return preflightCronRepoint({
      seams: seamsFactory(),
      manifestPath: manifestArg || CRON_DRIFT_MOD.MANIFEST_PATH,
      log: (s) => console.log(s),
    });
  }

  console.log(
    onlyArm
      ? `prod-prober: NARROWED DIAGNOSTIC run of arm ${onlyArm}`
      : `prod-prober: live run, ${ARMS.length} registered arm(s)`,
  );
  const result = await runProber({ seams: seamsFactory(), env: process.env, onlyArm });
  return result.exitCode;
}

/**
 * ⛔ THE REALPATH-SAFE MAIN-MODULE GUARD, ADOPTED FROM `scripts/lint-app-guc.mjs`
 * (164.8.5-REVIEW-R1 IN-R1-03; pre-existing, introduced in `42868a9b`).
 *
 * The guard used to be a FILENAME-SUFFIX test on `process.argv[1]`, whose
 * failure is the MIRROR of the `[VAC04-C2]` lesson its sibling documents. That
 * one no-ops on a symlinked or space-bearing path and silently turns the CLI
 * into a library; this one over-fired — ANY process whose `argv[1]` merely
 * ended with this file's basename, including a future `scripts/<other>/run.mjs`
 * that imports this module, would execute this CLI and call `process.exit`.
 * ⛔ The old form is deliberately NOT quoted here: the wiring test asserts its
 * ABSENCE from this file, so writing it in prose would red the suite.
 *
 * Comparing REAL PATHS answers both: the resolved entry point either is this
 * file or it is not, however it was spelled. The `catch` keeps a
 * non-existent-but-resolvable `argv[1]` from throwing at module load.
 */
function invokedDirectly() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return resolve(process.argv[1]) === fileURLToPath(import.meta.url);
  }
}

if (invokedDirectly()) {
  let code = 3;
  try {
    code = await main(process.argv.slice(2));
  } catch (err) {
    console.error(`ERROR: prod-prober crashed before it could report: ${err && err.message}`);
  }
  process.exit(code);
}
