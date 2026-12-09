# Runbook — Prod-Prober Dispatch Go-Live (PROBER, Phase 280, OPSA-01)

**Owner:** founder owns the token and the Vault steps. The schedule and manifest steps run in ONE
session, by the founder or by an agent session that has first reported the exact statement as a plan
and been told to run it · **Audience:** whoever takes the prober's PROD-side trigger live, months from
now, with no memory of this phase · **Risk:** registering a live PROD `cron.job` that holds the means to
start a GitHub workflow, while the committed cron-drift oracle stays behind it. The cost is stated in
[Blast radius](#blast-radius--read-this-before-the-pre-flight-not-after-it) — read it before the
pre-flight, not after it.

⛔ **This file carries placeholders only.** The repository is public. No token value, no PROD project
reference, no email address and no machine path belongs here, and none may be added by whoever edits it.

## What this activates

One hourly PROD `pg_cron` job named `prod_prober_dispatch`, running
`SELECT public.prod_prober_dispatch();`. What it does, in one paragraph: it reads the Vault secret
`github_prober_dispatch_token`, and posts it as a bearer token to GitHub's `workflow_dispatch` endpoint
for `prod-prober.yml` with `ref = main` and the inputs `mode = probe`, `trigger = pg_cron`. The prober
then runs exactly as it does on a schedule, except that a run carrying `trigger=pg_cron` takes the
unattended exit-0 posture (a red result files or updates the incident issue and never puts a red check
on main's HEAD, which would make Railway skip the deploy that fixes production).

**Why this exists.** GitHub's `schedule:` is best-effort. Measured over the 30 days before Phase 280
(2026-11-07 to 2026-12-07): 12.9 % of the expected hourly ticks arrived, the median gap between
contacts was 7.40 h, the maximum 26.15 h, and 10 gaps were over the watchdog's 10 h 25 m ceiling. PROD's
own `pg_cron` is the trigger that is ours to keep reliable, so it becomes the primary trigger and
`schedule:` stays in the workflow as a best-effort fallback.

**The migration that must have applied first.** `supabase/migrations/20261207120000_prod_prober_dispatch.sql`
creates the function this schedule calls. If it has not applied, the job errors on every tick
(`undefined_function` in `cron.job_run_details`). Migrations auto-apply to PROD once the TEST apply
succeeds (since 2026-09-23 there is no reviewer gate), so by the time you read this it has normally
applied already. Pre-flight P1 checks it.

## Order is the safety property

Do these in this order. Reversing any two of them has a stated failure:

1. **The phase merge lands** the workflow's `trigger` input and the migration. GitHub rejects a
   dispatch body that names an input the workflow on `main` does not declare with **HTTP 422**, and
   `net.http_post` is fire-and-forget, so that refusal would sit in `net._http_response` behind a green
   cron tick. The dispatch-wiring vitest binds the function's body to the workflow so the two cannot
   drift alone.
2. **F0, the Data API exposure check** (founder, BLOCKING, below). It comes BEFORE the token is
   stored: once the token is in Vault the first tick puts it in a world-readable-if-exposed queue.
3. **Token and Vault** (founder steps below).
4. **Pre-flight** (all blocking).
5. **Step 1, the schedule.**
6. **Step 2, the manifest re-capture and its PR, in the same session.**
7. **First tick.**
8. **The measurement window.**

## F0 — the Data API must NOT expose the `net` schema (founder, BLOCKING, BEFORE the token exists)

⛔ **Do this before the token is created or stored.** It is the control founder ruling 3 (replaced
2026-12-08, "Accept as named residual") made the acceptance of `[280-PGNET-QUEUE-PUBLIC-READ]` depend on
(see [Blast radius](#blast-radius--read-this-before-the-pre-flight-not-after-it), item 2).

Click path, in the Supabase Dashboard:

1. Select the PRODUCTION project (confirm its name; P0 below re-proves it from the database).
2. **Project Settings** (the gear icon, bottom of the left sidebar) → **Data API** → the
   **"Exposed schemas"** field.
   - Older dashboards: **Settings → API → "Data API Settings" → "Exposed schemas"**.
3. Read the list. **Expected:** `net` is ABSENT. Typically the field holds `public` and `graphql_public`
   only.
4. **If `net` is present: STOP.** Do not create or store the token. Tell the phase agent (or whoever owns
   this go-live) what the field says. Do not remove `net` from the field on a guess: other exposed schemas
   may be deliberate, and the change is a PROD API-surface change that needs its own decision.

**Why this is the gate.** The measured ACL on `net.http_request_queue` and `net._http_response`
(2026-12-07, PROD) grants ALL privileges to PUBLIC on `supabase_admin`-owned pg_net tables, and a
`postgres`-run migration cannot revoke it (the REVOKE is refused with a warning and does nothing). With
the grant unremovable from this repository, the only thing between an `anon` or `authenticated` client and
a queued bearer token is that PostgREST does not serve the `net` schema. This check proves that, and
nothing else does.

**The accepted residual — `[280-PGNET-QUEUE-PUBLIC-READ]` (founder, 2026-12-08).** For the seconds a
dispatch request waits in `net.http_request_queue`, its headers (the bearer token included) are readable
through the PUBLIC grant by any database role that can reach the table. Accepted because:

- the token is fine-grained, scoped to this one repository, carries the Actions permission only, and
  expires;
- the queue row lives for seconds: until the pg_net worker sends it, at most the 10 s timeout;
- the Vault-held analytics service key already has the same exposure through the existing cron ticks'
  `X-Service-Key` header.

Acceptance holds only while F0's answer is "`net` absent". Re-run F0 whenever the Data API settings are
touched, and on every token rotation.

## Founder steps — the token and the Vault secret

The founder creates and stores the token. No agent session handles its value, and the value is never
pasted into a chat, a commit, an issue or an agent session.

1. In GitHub, create a **fine-grained personal access token**:
   - **Resource owner:** the owner of this repository.
   - **Repository access:** "Only select repositories", with this repository alone.
   - **Repository permissions:** Actions set to "Read and write". (Metadata is read-only and is added
     automatically.) Nothing else.
   - **Expiration:** set one.
2. ⛔ **Record the expiration date and set a rotation reminder before it.** There is no alarm on the
   dispatch response itself (decision "Option A", Phase 280), so the expiry date is the first line of
   defence. Write the date where the founder will see it, not only here.
   ⛔ **CORRECTED 2026-12-08 (Phase 280 review fixer round) — what notices a dead dispatch.** This step
   said "A dead token is caught only by the 10 h 25 m watchdog": the dispatch fails, nothing starts the
   prober, contacts stop, and `prod_prober_cadence_check` alarms once the ceiling is crossed. That holds
   only if nothing else contacts. It does not hold while `schedule:` delivers: the fallback's contacts keep the watchdog green, because it judges the
   newest `prod_prober` contact of ANY trigger. The signal that does is the prober defect that fires on
   no `trigger=pg_cron` contact in the last 3 h (one missed or cancelled hourly dispatch does not fire it). The contact row now records
   `metadata->>'trigger'` as `pg_cron`, `schedule` or `workflow_dispatch`, and the defect is armed only
   once `scripts/prod-prober/cron-manifest.json` lists an active `prod_prober_dispatch` job, so it
   switches on when Step 2's PR merges, not before. It reaches a human through the prober's incident
   issue. The watchdog stays the backstop for the case where NOTHING contacts, `schedule:` included.
3. Store it as Vault secret **`github_prober_dispatch_token`**, preferably through the Supabase
   dashboard's Vault UI so the value never enters SQL-editor history. If SQL is used, the shape is:

   ```sql
   SELECT vault.create_secret('<paste the token here>', 'github_prober_dispatch_token', 'prod-prober workflow_dispatch token');
   ```

   The placeholder is the only thing that may ever be written into this file. A second secret with the
   same name makes the function refuse (it raises on more than one row), so use the dashboard's edit
   action to change an existing one.

## Schedule

Minute 5 of every hour: `5 * * * *` (derived 2026-12-07).

The derivation, from `scripts/prod-prober/cron-manifest.json` captured 2026-11-24:

- **Outside `match_engine_cron`'s window.** `match_engine_cron` runs at minute 0, and the prober's
  `cron-obs` arm attributes any `net._http_response` row created within 90 seconds of that run's start to
  it (`CRON_OBS_SQL`). A dispatch at minute 0 or 1 would have its own response read as the match
  engine's answer.
- **Strictly before `prod_prober_cadence_check`'s minute.** The watchdog runs at minute 20, so a contact
  triggered at minute 5 has landed before the watchdog looks for one.
- **No other hourly job at minute 5.** The manifest's hourly jobs sit at minutes 0, 20, 25, 35, 40, 50
  and 55, so the first-tick reading below sees only this job's response.

⛔ **Re-derive from the committed manifest when you run this session — do not trust this paragraph.** The
manifest is the oracle; this is one reading of it on a date that will pass. The dispatch-wiring vitest
(`src/__tests__/prod-prober-dispatch-wiring.test.ts`) enforces the window and the ordering against the
manifest, and reds if this file's statement drifts into the match-engine window.

## Blast radius — read this BEFORE the pre-flight, not after it

1. **The token can dispatch ANY `workflow_dispatch` workflow in this repository.** Actions write is
   granted per repository, not per workflow. That is why the token is fine-grained, scoped to this
   repository alone, and carries an expiry.
2. **While a request waits in `net.http_request_queue` its headers, the bearer token included, are
   readable through a PUBLIC grant.** Measured 2026-12-07 on PROD: the ACL on `net.http_request_queue`
   and `net._http_response` is ALL privileges to PUBLIC, on `supabase_admin`-owned pg_net tables that a
   `postgres`-run migration cannot revoke. The function is owner-only, but the queue row is not, and the
   same is already true of the `X-Service-Key` header the other cron posts carry. The only gate between
   an `anon` or `authenticated` client and the row is that the Data API does not expose the `net` schema,
   which is what F0 checks. The founder accepted the rest as the named residual
   `[280-PGNET-QUEUE-PUBLIC-READ]` (2026-12-08): see F0 for the reasons and its limits.
3. **`cron-drift` fires on every prober run until the manifest PR merges.** PROD carries a job the
   committed manifest does not, from the moment Step 1 succeeds. Expect one or two red hourly runs. The
   remedy is to finish Step 2, never to wait it out or to silence the arm.
4. **`schedule:` is kept as a fallback and can add a run.** `concurrency: group: prod-prober` serialises
   it, so two runs in one hour queue rather than overlap.
5. **A user with write access can dispatch the workflow by hand with `trigger=pg_cron`.** That softens
   one run's exit code and nothing else: the incident step is event-agnostic, so the issue is still filed
   or updated. Accepted (T-280-17).
6. **Migrations auto-apply to PROD after TEST** (since 2026-09-23, no human reviewer gate), so any review
   a change to the function needs happens before its merge.

## Pre-flight — ALL BLOCKING

Any item below that does not return its expected answer is an ABORT: do not run Step 1.

### P0 — which database is this? (FIRST, every session)

`current_database()` is `postgres` on both projects and proves nothing. Before any statement below
that writes:

```sql
SELECT shobj_description(oid, 'pg_database') AS which_database
  FROM pg_database WHERE datname = current_database();
```

- **Expected:** the hand-set marker naming PRODUCTION (see `CLAUDE.md`, "Which database am I on?").
- **Abort if:** it names anything else, or comes back NULL. A NULL marker means the label was lost —
  re-set it before writing, never proceed on a guess. This checkout's linked CLI and the browser SQL
  editor carry no other production guard.

### P1 — the function exists, is SECURITY DEFINER and owner-only

```sql
SELECT p.prosecdef,
       pg_get_userbyid(p.proowner) AS owner,
       (SELECT string_agg(CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END, ',')
          FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
         WHERE a.privilege_type = 'EXECUTE' AND a.grantee <> p.proowner
       ) AS non_owner_grantees
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE n.nspname = 'public' AND p.proname = 'prod_prober_dispatch' AND p.pronargs = 0;
```

- **Expected:** one row, `prosecdef = t`, `non_owner_grantees` NULL.
- **Abort if:** zero rows (the migration has not applied), `prosecdef = f`, or `non_owner_grantees`
  non-null.

### P2 — the secret exists exactly once (without reading it)

```sql
SELECT count(*) AS n_tokens FROM vault.secrets WHERE name = 'github_prober_dispatch_token';
```

`vault.secrets` is the encrypted table: this decrypts nothing and reads no value.

- **Expected:** `n_tokens = 1`.
- **Abort if:** 0 (every tick would raise) or more than 1 (the function refuses a duplicate).

### P3 — main's workflow declares the `trigger` input

```bash
git fetch origin main
git show origin/main:.github/workflows/prod-prober.yml | grep -n '^      trigger:'
```

- **Expected:** one line.
- **Abort if:** no output. The workflow edit has not reached `main`, and every dispatch would be refused
  with 422.

### P4 — the committed manifest agrees with live PROD, BEFORE anything changes

```bash
node scripts/prod-prober/run.mjs --preflight-repoint
```

- **Expected:** exit 0 and `preflight-repoint: PROD cron.job matches the committed manifest (… row(s)).
  Safe to proceed.`
- **Abort if:** non-zero. Exit 1 means the comparison found a defect — read the printed remedy per defect
  kind first. Exit 3 means nothing was measured (an unreadable manifest, an unlabelled database or an
  unparseable `cron.job` reading); a 3 is not a pass.

### P5 — the working tree is clean

```bash
git status --short
```

- **Expected:** empty. The manifest Step 2 writes must be reviewable as a diff against a known-clean
  baseline.
- **Abort if:** any output. Commit or set aside pending work first.

---

## Step 1 — the schedule (LIVE op 1 of 2)

```sql
SELECT cron.schedule('prod_prober_dispatch', '5 * * * *', $$SELECT public.prod_prober_dispatch();$$);
```

`cron.schedule` UPSERTs on `(jobname, username)`, so this statement is safe to re-run. The return value
is the jobid — record it.

**Verify, in the same session:**

```sql
SELECT jobid, jobname, schedule, active FROM cron.job WHERE jobname = 'prod_prober_dispatch';
```

- **Expected:** one row, `schedule = '5 * * * *'`, `active = t`.

⛔ **This statement lives HERE and in no migration file.** A migration that wrote the live job catalog
would be the first in this repository to do so, and it would make every later merge an unreviewed
catalog write. The statement is reported before it runs, then pasted into a database session, as the
earlier PROD cron activations were.

## Step 2 — the manifest, in the SAME session (LIVE op 2 of 2)

⚠️ **Part of the operation, not follow-up.** The moment Step 1 succeeds, PROD carries a job the committed
manifest does not, and `cron-drift` reports drift on every prober run until it is re-captured.

Capture the oracle, either:

- locally, with the PROD database password exported in the environment:
  `node scripts/prod-prober/run.mjs --capture-manifest --out <scratch path outside the repository>`; or
- through the workflow: `gh workflow run prod-prober.yml --ref main -f mode=capture-manifest`, then
  `gh run download` of its `cron-manifest` artifact (kept 7 days).

It refuses and writes nothing on an unlabelled database, a `cron.job` record it cannot parse, or a row
that fails a hygiene rule. A refusal is information, not an obstacle.

Then diff against the committed file:

```bash
diff scripts/prod-prober/cron-manifest.json <scratch path>/cron-manifest.json
```

- **Expected:** exactly ONE new row, `prod_prober_dispatch`, `5 * * * *`, active, command
  `SELECT public.prod_prober_dispatch();`, and nothing else. Read that row's command before committing:
  the manifest is a committed, world-readable file.
- **Abort (do not move the file into place) if:** any OTHER job differs. PROD drifted somewhere this
  runbook was not looking, and committing the manifest would bless it.

On the expected diff: move the file into place, commit it on a fresh branch with a CHANGELOG entry and a
4-digit `VERSION` / `package.json` bump (byte-equal strings, never `npm version`), nothing under
`.planning`, and open the PR. The dispatch-wiring vitest then checks the new row against the statement
above.

⚠️ **Merging this PR arms `prober-dispatch-silent`.** The defect fires when no `trigger=pg_cron`
contact completed in the last 3 h, so it can fire on prober runs before the first `pg_cron` contact
completes (about the first hour after the schedule went live). Every such run raises it, `pg_cron` and
`schedule:` runs alike, and each comments on the same open incident. That warm-up red is expected; it must
clear once one `pg_cron` contact exists. If it does not, read the first-tick section below.

## First tick — what to expect

After the next minute 5, read the response the dispatch produced. `net.http_post` is asynchronous: the
cron history only proves the function was INVOKED.

```sql
SELECT created, status_code, timed_out, error_msg IS NOT NULL AS has_error_msg, left(content, 200) AS body_head
  FROM net._http_response
 WHERE created > now() - interval '30 minutes'
   AND extract(minute FROM created) BETWEEN 5 AND 6
 ORDER BY created DESC;
```

No other pg_net caller posts in that minute window (see the schedule derivation).

- **Any 2xx is delivered.** GitHub documents a 200 with run details, and its changelog a 204 default, so
  assert no specific 2xx.
- **Classify a failure by status:**
  - **401** — the token is wrong or expired.
  - **403** — a missing permission, or a missing `User-Agent` (the function sends one).
  - **404** — the token cannot see this repository, or the workflow path is wrong.
  - **422** — an input the workflow on `main` does not declare. Re-check P3.
  - `timed_out` true or `error_msg` set — a transport failure; the request never got an answer.

Then confirm the run started, and that the contact was written:

```bash
gh run list --workflow prod-prober.yml --limit 5 --json event,createdAt,conclusion
```

- **Expected:** a `workflow_dispatch` run created at minute 5, conclusion `success` (a `trigger=pg_cron`
  run exits 0 after a defect warning, so a red prober still reads `success` here and shows in the issue).

```sql
SELECT completed_at, status, metadata->>'trigger' AS trigger FROM public.cron_runs
 WHERE cron_name = 'prod_prober' AND metadata->>'trigger' = 'pg_cron'
 ORDER BY completed_at DESC LIMIT 1;
```

- **Expected:** a `trigger = pg_cron` row newer than the tick. A newer row from the `schedule:` fallback
  or a hand dispatch does not count: it would pass a dispatch that never ran.

## Watching it — the SC-1 measurement

The acceptance is stated BEFORE measuring (CONTEXT): over a closed window of **at least 48 h**, starting
after go-live (at or after the first dispatched contact),

- at least **90 %** of the window's clock hours have at least one `prod_prober` contact written by the
  dispatch, that is a `public.cron_runs` row with `metadata->>'trigger' = 'pg_cron'` (count each clock
  hour once, so a double contact cannot inflate the figure), and
- **no gap** exceeds **2 h**, measured between consecutive `pg_cron` contacts AND from the window start
  to the first contact AND from the last contact to the window end.

Only `pg_cron` contacts count. The `schedule:` fallback and hand dispatches also write a contact row
(`metadata->>'trigger'` is `schedule` or `workflow_dispatch` for them), and a dead dispatch would
otherwise read as healthy while the fallback delivers. The watchdog's own contact check is a different
thing: it judges the newest contact of ANY trigger.

Choose the window BEFORE reading, and state it as two UTC instants on whole hours, `<window start, UTC>`
and `<window end, UTC>`, with the end at least 48 h after the start and not in the future. Reading the
result before the window has closed is not a reading.

Run the marker query first (it must name PRODUCTION, as in P0), then the measurement. Both are read-only.

```sql
SELECT shobj_description(oid, 'pg_database') AS which_database
  FROM pg_database WHERE datname = current_database();
```

```sql
WITH w AS (
  SELECT '<window start, UTC>'::timestamptz AS s,
         '<window end, UTC>'::timestamptz   AS e
),
c AS (
  SELECT r.completed_at
    FROM public.cron_runs r, w
   WHERE r.cron_name = 'prod_prober'
     AND r.metadata->>'trigger' = 'pg_cron'
     AND r.completed_at >= w.s
     AND r.completed_at <  w.e
),
series AS (               -- the contacts, closed by a sentinel row at EACH end of the window
  SELECT completed_at AS t FROM c
  UNION ALL SELECT s FROM w
  UNION ALL SELECT e FROM w
),
gaps AS (
  SELECT t - lag(t) OVER (ORDER BY t) AS gap
    FROM series
),
hours AS (                -- the clock hours in [start, end)
  SELECT h FROM w, generate_series(w.s, w.e - interval '1 hour', interval '1 hour') AS h
),
cov AS (
  SELECT count(*) AS clock_hours,
         count(*) FILTER (WHERE EXISTS (
           SELECT 1 FROM c WHERE c.completed_at >= h AND c.completed_at < h + interval '1 hour'
         )) AS hours_with_contact
    FROM hours
)
SELECT (SELECT e - s FROM w)                                                 AS window_len,
       (SELECT count(*) FROM c)                                              AS contacts,
       cov.clock_hours,
       cov.hours_with_contact,
       round(100.0 * cov.hours_with_contact / nullif(cov.clock_hours, 0), 1) AS coverage_pct,
       (SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY gap) FROM gaps)   AS median_gap,
       (SELECT max(gap) FROM gaps)                                           AS max_gap
  FROM cov;
```

The two sentinel rows are the window start and end themselves. They are excluded from `contacts` (counted
from `c`) and exist only so that the gap before the first contact and the gap after the last one are rows
in `max_gap`; with no contact at all, `max_gap` is the whole window. `clock_hours` is the hours in
`[start, end)`, so a start and end that are not whole hours skew the count: keep them on the hour.

**Pass** when `window_len` is at least 48 h, `coverage_pct` is at least 90, and `max_gap` is at most 2 h.
All three are read from the one row.

Corroborate, but do not decide from it, with the run list (the `event` field separates `schedule` from
`workflow_dispatch`; use `--created` if the window needs more than 200 rows):

```bash
gh run list --workflow prod-prober.yml --limit 200 --json event,createdAt,conclusion
```

Compare with the pre-fix baseline in "What this activates" (12.9 % delivery, median gap 7.40 h, max
26.15 h). The watchdog's 10 h 25 m `c_contact_ceiling` stays the alert threshold; the 2 h and 90 %
figures are this measurement's acceptance, not a new alarm.

## Rotation

Before the recorded expiry: create a new token with the same scopes, update the Vault secret
`github_prober_dispatch_token` through the dashboard, read the next first tick again (the section above),
then revoke the old token in GitHub.

## Rollback

```sql
SELECT cron.unschedule('prod_prober_dispatch');
```

Then, in the SAME session, for the same reason as Step 2: re-capture the manifest, diff it against the
committed one (expect the one row REMOVED and nothing else), and commit the re-captured file by the same
route as Step 2.

Then:

1. Revoke the token in GitHub.
2. Delete the Vault secret `github_prober_dispatch_token` through the dashboard.
3. Only if the function itself must go, run `supabase/migrations/down/20261207120000-rollback.sql` (callers
   first: the job above must already be unscheduled).

**What rolling back costs.** The prober goes back to GitHub's best-effort `schedule:` alone, the delivery
the measurement above records (12.9 %). The watchdog keeps alarming at its 10 h 25 m ceiling, and the
`trigger=pg_cron` defect goes quiet by itself once the manifest no longer lists the dispatch job.

## What this runbook deliberately does not cover

- **PROD `pg_cron` itself stopping.** `[PGCRON-LIVENESS-UNWATCHED-01]` stays the named residual: if
  `pg_cron` stops, this dispatch and the watchdog stop together.
- **An alarm on a failing dispatch response (Option A).** Nothing reads `net._http_response` for the
  dispatch automatically. A dead or wrong token is seen by the prober defect for no
  `trigger=pg_cron` contact in 3 h (armed once the manifest lists an active `prod_prober_dispatch`
  job, see founder step 2) and by a human reading `net._http_response`.
  ⛔ **CORRECTED 2026-12-08:** this bullet said "A dead or wrong token is seen by the 10 h 25 m watchdog". It is not
  while `schedule:` delivers fallback contacts.
- **The analytics alert path** that `prod_prober_cadence_check` posts to; see
  `docs/runbooks/prod-prober-cadence-go-live.md`.
