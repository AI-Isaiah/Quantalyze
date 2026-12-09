# Phase 280: PROBER - Research

**Researched:** 2026-12-07
**Domain:** PROD-side pg_cron to GitHub `workflow_dispatch` trigger (SECURITY DEFINER + pg_net + Vault), plus two edits to the prod-prober's `cron-obs` arm (no remote text in public issues; partial/ok match runs with failures page).
**Confidence:** HIGH on in-repo mechanics (every census, pin and leak site was opened this session); MEDIUM on GitHub/pg_net external behaviour (docs read, nothing executed against GitHub or PROD).

<user_constraints>
## User Constraints (from CONTEXT.md)

### Locked Decisions

**Founder rulings (2026-12-07, via AskUserQuestion, relayed by the coordinator)**
- OPSA-01: "Trigger from PROD pg_cron (Recommended)". PROD's hourly pg_cron calls GitHub's `workflow_dispatch` API for `prod-prober.yml`. The 10 h 25 m ceiling (`c_contact_ceiling`) is KEPT unchanged. The founder creates a fine-grained GitHub token (this repository only, Actions: write) and stores it in PROD Vault; no agent ever handles the token value. `api.github.com` is added to the allowed-destinations check. The new cron row and the cron-manifest re-capture go through the migration/runbook path, and any hand PROD write is reported as a plan before it is done. Reversibility: costly (a new PROD Vault secret, a new SECURITY DEFINER function posting a credential off-database, and a new live `cron.job` row the cron-drift oracle must carry).
- OPSA-05: "Any failure, partial and ok (Recommended)". Any `partial` OR `ok` match-engine run with `failed > 0` raises a named prober defect (a paging defect in the public issue, not a log line). Reversibility: costly (reverses decision MATCH-ARM (Phase 246) in the arm header, `MATCH_BODY_HEALTHY` and their pins).

**OPSA-01 shape (follows from the ruling)**
- Migration ships the callable only: a new SECURITY DEFINER function (working name `public.prod_prober_dispatch()`) that reads the Vault secret, refuses a missing / blank (space, tab, CR, LF) / non-unique secret by RAISE, and posts with `net.http_post` to the one exact URL `https://api.github.com/repos/<owner>/<repo>/actions/workflows/prod-prober.yml/dispatches` with body `{"ref":"main","inputs":{"mode":"probe"}}`. The destination guard is EQUALITY against a constant allow-list holding exactly the GitHub origin (and the loopback discard literal `http://127.0.0.1:9` only if the lane needs it), the same shape and refusal wording as `c_allowed_origins` in `20261127130000_cron_destinations_exact.sql`. No exception handler swallows a post failure. Owner-only EXECUTE, `SET search_path`, per this repo's SECDEF hardening. Reversibility: costly (forward migration auto-applies to TEST then PROD on merge with no human stop).
- Vault secret name: `github_prober_dispatch_token`. Founder steps (token scopes, Vault statement shape without the value) go in the runbook and in the phase report. Reversibility: costly (the founder creates it once).
- Live `cron.schedule(...)` is NOT in the migration. It is a runbook-driven live op (precedent: `docs/runbooks/prod-prober-cadence-go-live.md`, Phase 164.1.1), with the `scripts/prod-prober/cron-manifest.json` re-capture as a step of the same session. The plan reports the exact PROD write before it is run.
- The dispatch minute must stay outside `CRON_OBS_SQL`'s 90-second response window after `match_engine_cron` (`0 * * * *`), otherwise GitHub's empty 204 body is attributed to a match-engine run and reads `cron-body-unreadable`. Working choice: minute 5 (`5 * * * *`), so the run's contact lands before the cadence check at minute 20. Re-derive from the manifest at plan time.
- Post-go-live: the delivered cadence is re-measured over a stated window (both `gh run list` and the PROD `cron_runs` contact rows) and compared with hourly. Pre-fix baseline, measured 2026-12-07: 2026-11-07..12-07 94 scheduled runs over 729.3 h (12.9 %), median gap 7.40 h, max 26.15 h, 10 gaps over 10 h 25 m; 2026-11-30..12-07 16 runs over 173.5 h (9.2 %), median 8.64 h, max 26.15 h. PROD `prod_prober_cadence_check` recorded stale ticks 2/9/14/14/7 on 2026-11-30..12-04 (the alarm already fires; what is missing is delivery).

**OPSA-02 shape**
- `cron-non-2xx` keeps status code, run id, day/time and counts; the `Body (first 200 chars)` excerpt is removed (at most a body LENGTH or a fixed lowercase tag). `cron-transport-error` replaces `error_msg` with a tag from a closed set (e.g. `timeout`, `connection`, `dns`, `tls`, `other`), never the remote string.
- A test feeds a remote body and an error string carrying a distinctive marker through the arm and fails if the marker reaches any defect line.

**OPSA-05 shape**
- New named defect kind (working name `cron-body-allocator-failed`) for `ok` or `partial` with `failed > 0`; it prints only the status token and integers. `MATCH_BODY_HEALTHY` and the arm header stop calling `partial`/`ok` with failures healthy.
- `failed` is read by a bounded extractor that works on the 200-char head (it is the fourth key of every `cron_recompute` dict), not only by full `JSON.parse`. An `ok`/`partial` body whose `failed` count cannot be read is `cron-body-unreadable`, never green.
- Fixture with `partial` + `failed > 0` (and one with `ok` + `failed > 0`) shown RED on today's arm first (PROOF-01).

**Decided autonomously**
- [OPSA-01] Keep GitHub's `schedule:` trigger beside the pg_cron dispatch as a best-effort fallback, with the header comment saying PROD pg_cron is the primary trigger.
- [OPSA-01] A failing dispatch (401/403/404) is backstopped by the kept 10 h 25 m contact watchdog; the planner may add a named cron-obs step over dispatch responses if it fits the existing response-reading idiom (additive prober code, no schema).
- [OPSA-02] Exact tag vocabulary for transport errors: a small closed set chosen by the planner from what pg_net's error_msg actually carries.
- [OPSA-05] Defect kind name: `cron-body-allocator-failed` (planner may rename before ship).

### Claude's Discretion
- Plan split, file layout of new tests, gate SQL test shape for the new SECDEF function (pg-lane `net` stand-in, as `test_prod_prober_cadence.sql` does).

### Deferred Ideas (OUT OF SCOPE)
- Making the match engine itself return a non-`ok` status when `0 < failed <= processed` (analytics-service change). Not ruled; the prober defect covers the signal.
</user_constraints>

<phase_requirements>
## Phase Requirements

| ID | Description | Research Support |
|----|-------------|------------------|
| OPSA-01 | Delivered cadence matches the declared hourly cadence; a gap above the threshold is detected and alerted | New `public.prod_prober_dispatch()` (shape in Code Examples), workflow posture fix (Pitfall 1), census list (Section "Censuses a new gate file moves"), runbook + measurement protocol (Section "OPSA-01 live ops") |
| OPSA-02 | No `cron-obs` defect line copies remote text into a public issue; a test fails if it does | Three leak sites (`:639`, `:650`, `:673`), closed tag set, marker-leak test shape (Section "OPSA-02") |
| OPSA-05 | `partial`/`ok` with `failed > 0` is no longer healthy; RED fixture on today's arm | Extractor, new kind checklist, every pin that flips (Section "OPSA-05") |
</phase_requirements>

## Summary

The phase is three independent edits to one instrument. OPSA-02 and OPSA-05 are prober-only (`scripts/prod-prober/arms/cron-obs.mjs`, the self-test embedded in `scripts/prod-prober/run.mjs`, fixtures, `src/__tests__/prod-prober-wiring.test.ts`). OPSA-01 is a new SECURITY DEFINER function that posts a GitHub credential from PROD, a workflow edit, and a founder-gated live op.

Four findings change the plan versus CONTEXT as written. (1) A dispatched run is not a `schedule` event, so the POSTURE LINE exits with the script's status and an hourly dispatch would put a red `probe` check on main's HEAD whenever PROD has a defect: the Railway wait-for-CI deadlock the line exists to prevent. The locked body (`mode` only) cannot tell a cron dispatch from a human one. (2) Because `schedule:` stays as fallback, a dead GitHub token (fine-grained tokens expire) silently restores the pre-fix cadence instead of alarming promptly. (3) There is a THIRD remote-text site, `cron-obs.mjs:673` (`the unrecognised status ${status}`, up to 40 characters from the body). (4) The shared GREEN base fixture `ok.json` itself carries a `partial` row with `"failed":1` (line 8), and a self-test scenario asserts `partial` with `failed 2` is healthy, so both flip under OPSA-05.

**Primary recommendation:** Ship in four plans: 01 OPSA-02, 02 OPSA-05 (sequential, both edit `cron-obs.mjs`, `run.mjs` and the wiring test), 03 OPSA-01 code (migration, new LANE-ONLY gate file, workflow input + posture, runbook), 04 OPSA-01 live ops (founder-gated, `human_needed`). Add one workflow input (`trigger`) so a pg_cron dispatch keeps the schedule path's exit-0 posture.

## Architectural Responsibility Map

| Capability | Primary Tier | Secondary Tier | Rationale |
|------------|-------------|----------------|-----------|
| Hourly trigger of the prober | Database / Storage (PROD `pg_cron` + `net.http_post`) | GitHub API (`workflow_dispatch`) | Founder ruling: GitHub's `schedule:` is best-effort; PROD's own clock is the driver |
| Credential custody (GitHub token) | Database / Storage (Vault) | none | Founder stores it; the SECDEF function reads it; the workflow never sees it |
| Destination allow-list | Database / Storage (function constant + catalogue verify block) | none | Same two-layer idea as `c_allowed_origins`, but the URL is a constant here |
| Exit-code posture for a dispatched run | CI runner (`prod-prober.yml` probe step) | none | Railway waits on the check-suite of main's HEAD |
| Gap detection | Database / Storage (`prod_prober_cadence_check`, ceiling kept) | Prober contact write | Observer must not live on the thing it observes |
| Defect-line content (OPSA-02/05) | Prober script (`cron-obs.mjs`) | `incident.mjs` (renders the log verbatim) | The log is the public issue body |

## Standard Stack

No new libraries. No external packages are installed in this phase.

### Core (all in-repo, all read this session)
| Component | Location | Purpose |
|-----------|----------|---------|
| `public.prod_prober_cadence_check()` | `supabase/migrations/20261127130000_cron_destinations_exact.sql:250-405` | Latest body; idiom source for the Vault read, blank guard, exact-origin guard, un-swallowed post |
| pg-lane stand-ins 32 / 33 / 34 | `scripts/pg-lane/fixtures/` | Vault, `cron_runs`, `net.http_post` recorder (`net._lane_posts`) |
| Mutation runner | `scripts/mutation-runner/run.mjs` | RED-UNDER-M twins; `--file`, `--parse-only` |
| Prober self-test | `node scripts/prod-prober/run.mjs --self-test` | Runs in 0.2 s locally (measured: `0.213 total`); 131 scenarios |

### Alternatives Considered
| Instead of | Could Use | Tradeoff |
|------------|-----------|----------|
| New gate file `test_prod_prober_dispatch.sql` | New arms inside `test_prod_prober_cadence.sql` | Fewer census moves (no FILES_FLOOR, filesTotal, lint-scanned, LANE-ONLY site) but it moves that file's `ALL 9 ARMS EXECUTED` sentinel and the `ci.yml` derivation table, and couples to that file's G1/S1-first ordering rule. Recommend the new file (precedent: Phase 257 SEEDHOLD, commit `9a6e30391`). |
| `inputs.trigger` to key the posture | Key posture on "full probe run" (`inputs.arm == ''` and `mode == probe`) | Needs no new input but changes the pinned human-dispatch behaviour ("a human who asked for a reading deserves a truthful exit code"). Recommend the input. |

**Version verification:** not applicable (no packages). Package Legitimacy Audit: none required; nothing to install.

## Architecture Patterns

### System Architecture Diagram

```
PROD pg_cron (5 * * * *)                      GitHub API                    GitHub runner
  SELECT public.prod_prober_dispatch()  --->  POST /repos/<o>/<r>/actions/  ---> prod-prober.yml
    |  Vault read (count, max)                  workflows/prod-prober.yml/        (event = workflow_dispatch,
    |  count>1 / blank / newline -> RAISE        dispatches                        inputs mode=probe, trigger=pg_cron)
    |  constant URL == allow-list element?        Authorization: Bearer <vault>    |
    |  net.http_post (async, un-swallowed)        Accept, X-GitHub-Api-Version,    v
    v                                             User-Agent                       self-test -> probe -> contact write
  returns request id (BIGINT)                     answers 204 (200 only with       (public.cron_runs, cron_name prod_prober)
                                                  return_run_details)               |
                                                                                    v
  prod_prober_cadence_check (20 * * * *)  <---- reads max(completed_at) ----------  exit 0 if schedule OR trigger=pg_cron,
    c_contact_ceiling = 10 h 25 m                                                    else exit $status; issue step is event-agnostic
                                                                                    |
                                                         cron-obs arm  ------------>  defect lines -> log -> incident.mjs
                                                         (OPSA-02: tags only; OPSA-05: failed>0 kind)    parseLog -> PUBLIC issue
```

### Recommended file touch list
```
supabase/migrations/<ts>_prod_prober_dispatch.sql            # new function, REVOKE, catalogue-only verify
supabase/migrations/down/<ts>-rollback.sql                   # manual rollback (precedent: down/20261128120000-rollback.sql)
supabase/schema/functions/prod_prober_dispatch.sql           # generated: npm run schema:functions
supabase/tests/test_prod_prober_dispatch.sql                 # new LANE-ONLY gate, twinned arms
.github/workflows/prod-prober.yml                            # header, `trigger` input, posture condition
scripts/prod-prober/arms/cron-obs.mjs                        # OPSA-02 + OPSA-05
scripts/prod-prober/run.mjs                                  # DEFECT_KINDS, kinds list, red map, KIND_ASSERTIONS, scenarios, SELF_TEST_SCENARIOS, header :53
scripts/prod-prober/fixtures/cron-obs/                       # ok.json edit, new red fixtures
src/__tests__/prod-prober-wiring.test.ts                     # EXPECTED_DEFECT_KINDS, :1971 scenario count, posture pins :456, :482-525
docs/runbooks/prod-prober-dispatch-go-live.md                # new founder runbook
docs/runbooks/match-engine.md                                # two CORRECTED notes (:99 region, :475 region)
```

### Pattern 1: the dispatch function (copy the idiom, change four things)
**What:** Same skeleton as `prod_prober_cadence_check()` steps 6 onward, but the secret is `github_prober_dispatch_token`, the destination is constant (no `system_settings` read), and the headers are GitHub's.
**Verified idiom text** (`20261127130000_cron_destinations_exact.sql`):
- allow-list: `c_allowed_origins CONSTANT TEXT[] := ARRAY['https://quantalyze-analytics-production.up.railway.app', 'http://127.0.0.1:9'];` (`:291`) [VERIFIED: supabase/migrations/20261127130000_cron_destinations_exact.sql:291]
- Vault read (`:352-357`): `SELECT count(*), max(decrypted_secret) INTO v_cnt, v_key FROM vault.decrypted_secrets WHERE name = 'analytics_service_key';` then `IF v_cnt > 1 THEN RAISE EXCEPTION 'analytics_service_key is not unique in vault (% rows) — refusing to pick one', v_cnt;`
- blank guard (`:358`): `IF v_key IS NULL OR btrim(v_key, E' \t\r\n') = '' THEN RAISE EXCEPTION 'analytics_service_key missing from vault — refusing to send a null header';`
- destination guard (`:375-377`): `IF NOT (v_url = ANY (c_allowed_origins)) THEN RAISE EXCEPTION 'analytics_service_url in system_settings is not an allowed destination — refusing to post the analytics service key. The offending value is deliberately NOT echoed here; read it with an admin session. Allowed: exactly %', array_to_string(c_allowed_origins, ' or ');`
- post (`:386-399`): `SELECT net.http_post(url := …, headers := jsonb_build_object('Content-Type','application/json','X-Service-Key', v_key), body := …, timeout_milliseconds := 60000) INTO v_req; RETURN v_req;` with the comment `NOTHING BELOW IS WRAPPED IN AN EXCEPTION HANDLER THAT SWALLOWS`.
- ACL (`:405`): `REVOKE ALL ON FUNCTION public.prod_prober_cadence_check() FROM PUBLIC, anon, authenticated, service_role;`
**Header/SECDEF pins** (`:250-255`): `RETURNS BIGINT LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_catalog`.

### Anti-Patterns to Avoid
- **Editing `20261127130000` or its CHECK / four bodies to add the GitHub origin.** That would make the Railway analytics key postable to GitHub, move four VAC-04 `prod-body-ack` hashes, and shift every `nth` the cadence/tick/staleness gates use. The GitHub origin lives only in the new function's constant. [VERIFIED: migration header `:41-70` pins the function order and the `nth` addressing]
- **Using plain `CREATE OR REPLACE` for the new name.** Use plain `CREATE FUNCTION` so a name collision fails loud (SEEDHOLD precedent, `20261128120000_compute_job_seed_hold.sql`, "Plain CREATE FUNCTION, not CREATE OR REPLACE").
- **A verify block that reads rows or calls the function.** House rule: catalogue only (an apply-time call would fire a real post; TEST holds PROD's catalogue and no data). Do not require the Vault secret to exist at apply time: the migration auto-applies to TEST then PROD before the founder creates it.
- **Leaving the REVOKE implicit.** Supabase default privileges grant EXECUTE on a NEW function to anon/authenticated (SEEDHOLD header); the REVOKE must name `PUBLIC, anon, authenticated, service_role`, and the verify block must `aclexplode` it.

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| Reading a post's outcome | A time-window join over `net._http_response` | The by-request-id idiom in `20261202160000_ops_staleness_delivery_and_episodes.sql` (`delivery_cause` in the observer row's `metadata`, join at `:334`) | `net._http_response` has no job id; the arm's own `ambiguous-window.json` fixture documents the time-only join cannot attribute |
| Issue de-dup / open / close | New incident logic | `scripts/prod-prober/incident.mjs` `decideIncidentAction` | It is kind-independent on purpose; a wiring gate (`[164.8.3-01]`) scans it for kinds |
| Function snapshot, baseline drift | Hand-written snapshot | `npm run schema:functions` (`tsx scripts/dump-sql-functions.ts`) | Snapshot is `@generated`; `schema:functions:check` pins currency |
| Gate-twin machinery | Ad hoc neuter scripts | `RED-UNDER-M` objects per `scripts/mutation-runner/GRAMMAR.md` | PROOF-01 and the floors are enforced by it |

**Key insight:** every control in this phase already has a house idiom; the risk is the number of pins, not the design.

## OPSA-01 findings

### Q1.1 Exact shape of `public.prod_prober_dispatch()` (recommended)

Constants: owner/repo `AI-Isaiah/Quantalyze` [VERIFIED: `git remote -v` printed `origin https://github.com/AI-Isaiah/Quantalyze.git`, and CLAUDE.md already cites `repos/AI-Isaiah/Quantalyze/actions/runs`; both public]. Workflow file name `prod-prober.yml` (GitHub accepts the file name as `workflow_id`) [CITED: docs.github.com/en/rest/actions/workflows, "You can also pass the workflow file name as a string"].

Recommended body (planner finalises; every value below appears in a verbatim quote above or in the cited docs):

```sql
CREATE FUNCTION public.prod_prober_dispatch()
RETURNS BIGINT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $dispatch$
DECLARE
  v_tok  TEXT;
  v_cnt  INTEGER;
  v_req  BIGINT;
  -- Origin and path are SEPARATE literals on purpose: a gate twin can then move the origin alone.
  c_origin          CONSTANT TEXT   := 'https://api.github.com';
  c_path            CONSTANT TEXT   := '/repos/AI-Isaiah/Quantalyze/actions/workflows/prod-prober.yml/dispatches';
  c_allowed_origins CONSTANT TEXT[] := ARRAY['https://api.github.com'];
BEGIN
  SELECT count(*), max(decrypted_secret) INTO v_cnt, v_tok
    FROM vault.decrypted_secrets WHERE name = 'github_prober_dispatch_token';
  IF v_cnt > 1 THEN RAISE EXCEPTION 'github_prober_dispatch_token is not unique in vault (% rows) — refusing to pick one', v_cnt; END IF;
  IF v_tok IS NULL OR btrim(v_tok, E' \t\r\n') = '' THEN
    RAISE EXCEPTION 'github_prober_dispatch_token missing from vault — refusing to send a null header'; END IF;
  -- (recommended addition) trim, and refuse an embedded CR/LF, so a pasted trailing newline cannot corrupt the header
  v_tok := btrim(v_tok, E' \t\r\n');
  IF position(E'\r' IN v_tok) > 0 OR position(E'\n' IN v_tok) > 0 THEN
    RAISE EXCEPTION 'github_prober_dispatch_token carries a line break — refusing to build a header from it'; END IF;
  IF NOT (c_origin = ANY (c_allowed_origins)) THEN
    RAISE EXCEPTION 'prod_prober_dispatch destination is not an allowed destination — refusing to post the GitHub token. Allowed: exactly %', array_to_string(c_allowed_origins, ' or ');
  END IF;
  SELECT net.http_post(
           url := c_origin || c_path,
           headers := jsonb_build_object(
                        'Content-Type', 'application/json',
                        'Accept', 'application/vnd.github+json',
                        'X-GitHub-Api-Version', '2022-11-28',
                        'User-Agent', 'quantalyze-prod-prober-dispatch',
                        'Authorization', 'Bearer ' || v_tok),
           body := '{"ref":"main","inputs":{"mode":"probe","trigger":"pg_cron"}}'::jsonb,
           timeout_milliseconds := 10000
         ) INTO v_req;
  RETURN v_req;   -- NO exception handler anywhere in this body
END
$dispatch$;
REVOKE ALL ON FUNCTION public.prod_prober_dispatch() FROM PUBLIC, anon, authenticated, service_role;
```

Notes the planner must carry:
- **The equality guard is tautological on a constant URL.** `c_origin = ANY (c_allowed_origins)` is true by construction. It still earns its place as a tripwire for a future edit, but a gate cannot drive it with an input (the function takes none). See Q1.5 for the one way to make it falsifiable.
- **Do not include the loopback literal.** The lane does not need it: `net.http_post` on the lane is the recorder stand-in (fixture 34), so the real GitHub URL is simply recorded, never contacted. CONTEXT allowed it "only if the lane needs it": it does not.
- **`inputs.trigger` is NEW and conflicts with the locked body** `{"ref":"main","inputs":{"mode":"probe"}}`. It is required by Pitfall 1. Surface it to the founder/coordinator as a consequence of the ruling, not a new decision. Without it, drop `trigger` from the body and use the alternative posture key.
- Request headers: GitHub requires `Accept: application/vnd.github+json` (recommended), a valid `User-Agent` ("Requests with no `User-Agent` header will be rejected"; invalid gives `403 Forbidden`), and `X-GitHub-Api-Version` (omitted defaults to `2022-11-28`; `2022-11-28` is supported to March 10, 2028; `2026-03-10` also exists) [CITED: docs.github.com/en/rest/using-the-rest-api/getting-started-with-the-rest-api; docs.github.com/en/rest/about-the-rest-api/api-versions]. Send all three explicitly: do not depend on pg_net's default.
- **pg_net User-Agent:** the pg_net master source sets `CURLOPT_USERAGENT, "pg_net/" EXTVERSION` in `init_curl_handle` and notes libcurl leaves it out when the request headers carry their own [CITED: raw.githubusercontent.com/supabase/pg_net/master/src/core.c, via WebFetch summary]. PROD's installed pg_net version is unknown to this research, so the default is [ASSUMED] for PROD. The explicit header removes the dependency.
- **Response:** `POST /repos/{owner}/{repo}/actions/workflows/{workflow_id}/dispatches`, body `ref` (required) and `inputs` (optional, max 25 properties; keys must match the workflow's declared inputs; omitted inputs take their defaults) [CITED: docs.github.com/en/rest/actions/workflows]. Success is **204 No Content** unless the optional `return_run_details` is sent, which returns 200 with run ids [CITED: github.blog/changelog/2026-02-19-workflow-dispatch-api-now-returns-run-ids]. The current docs page shows 200 as the documented status; the changelog says the default stays 204. Nothing in this phase may assert a specific 2xx: treat any 2xx as delivered.
- **Token permission:** fine-grained PAT, repository permission **Actions: write** for this endpoint [CITED: docs.github.com/en/rest/authentication/permissions-required-for-fine-grained-personal-access-tokens, row `POST …/actions/workflows/{workflow_id}/dispatches | write | PAT`]. The permission is per repository, not per workflow: the token can dispatch ANY `workflow_dispatch` workflow in the repo. Record that in the runbook's blast radius.
- **Credential visibility inside the database:** any role that can use pg_net can read queued request headers from `net.http_request_queue` while a request waits, and Vault-decrypted values land in the `headers` column [CITED: supabase.com/kb/troubleshooting/database-roles-can-read-request-headers-queued-by-pg_net]. The same is already true of `X-Service-Key`; say so in the runbook rather than claim isolation.
- `timeout_milliseconds := 10000` is a recommendation (GitHub answers fast); the sibling functions use `60000`.

### Q1.2 How the lane tests a post

- Stand-in `net.http_post(url TEXT, body JSONB DEFAULT NULL, params JSONB DEFAULT '{}', headers JSONB DEFAULT '{"Content-Type": "application/json"}', timeout_milliseconds INT DEFAULT 5000) RETURNS BIGINT` inserts into `net._lane_posts (id, url, body, params, headers, timeout_milliseconds, called_at)` and returns that row's id [VERIFIED: scripts/pg-lane/fixtures/34-fixture-pg-net-stand-in.sql, body of `CREATE TABLE IF NOT EXISTS net._lane_posts` and `CREATE OR REPLACE FUNCTION net.http_post(`]. Parameter names are pg_net's own, so the named-argument call in the function resolves.
- Vault stand-in: `vault.decrypted_secrets (name TEXT PRIMARY KEY, decrypted_secret TEXT)` and `vault.create_secret(p_secret TEXT, p_name TEXT, p_description TEXT DEFAULT NULL)`, an upsert on `name` [VERIFIED: scripts/pg-lane/fixtures/32-fixture-vault-stand-in.sql]. **Because `name` is the PRIMARY KEY, the "not unique" (`v_cnt > 1`) arm cannot be driven by `create_secret`.** An arm must `ALTER TABLE vault.decrypted_secrets DROP CONSTRAINT …` (inside the rolled-back test transaction) before inserting a duplicate row, or the guard is untested. Existing gates carry the same limit.
- Test idiom: `DELETE FROM net._lane_posts;` then call inside a `BEGIN … EXCEPTION WHEN OTHERS THEN … GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT` block and assert on `count(*)`, the recorded url, and `headers ->> 'X-Service-Key'` [VERIFIED: supabase/tests/test_prod_prober_cadence.sql arms G1/S1, lines ~188-330]. For the new function assert `headers ->> 'Authorization'` equals `'Bearer ' || <seeded token>`, `headers ->> 'Accept'`, `headers ->> 'X-GitHub-Api-Version'`, `headers ->> 'User-Agent'`, `url` equal to the exact string, and `body` equal to the exact jsonb.
- The existing gate's setup list is the model (`RED-UNDER-SETUP`): `01-fixture-core`, `02-fixture-sanitize-tables`, `07-fixture-supabase-default-privileges`, `12-fixture-profiles-is-admin`, `15-fixture-auth-role`, `32`, `33`, `34`, then migrations. The new gate needs only `01`, `07`, `32`, `34` plus the new migration (no `cron_runs`, no `system_settings`); verify by running it. [ASSUMED: the minimal list; confirm with `node scripts/mutation-runner/run.mjs --file supabase/tests/test_prod_prober_dispatch.sql`].
- LANE-ONLY declaration (copy the exact shape; the marker must start a line and no other comment line may start with `-- LANE-ONLY:`): `-- LANE-ONLY: {"object":"net._lane_posts","fixture":"scripts/pg-lane/fixtures/34-fixture-pg-net-stand-in.sql","job":"sql-mutation","reason":"…"}` [VERIFIED: test_prod_prober_cadence.sql header]. `deriveLaneOnlySites` requires non-empty string `object` and `fixture`; the forward cross-check requires the stripped body to actually query the declared object [VERIFIED: src/__tests__/contracts/ci-anti-skip-gate.contract.test.ts, `deriveLaneOnlySites`, `stripSqlComments`].
- Do NOT add an `ALL N ARMS EXECUTED` sentinel line: files such as `test_compute_job_seed_hold.sql` and `test_apply_test_ledger_class.sql` declare none (`grep -c "ARMS EXECUTED"` printed 0 for both), and a declaring file joins the `ci.yml` derivation table. If the planner chooses to declare one, see the conditional rows in the census table.

### Q1.3 Censuses a new gate file moves (measured at HEAD, commands recorded)

Current values at HEAD, each read this session:

| Census | Current value | Read by | File |
|--------|--------------|---------|------|
| `FILES_FLOOR` | `export const FILES_FLOOR = 103;` | `grep -nE '^export const (FILES_FLOOR\|ARMS_FLOOR\|WAIVED_CEILING)' scripts/mutation-floors.mjs` | scripts/mutation-floors.mjs:1411 |
| `ARMS_FLOOR` | `export const ARMS_FLOOR = 1172;` | same | scripts/mutation-floors.mjs:3623 |
| `WAIVED_CEILING` | `export const WAIVED_CEILING = 0;` | same | scripts/mutation-floors.mjs:3741 |
| runner coverage | `coverage: files 103/130`, `arms: 0/1172/0` | `node scripts/mutation-runner/run.mjs --parse-only` | printed |
| lint corpus | `lint-sql-gates: scanned 130 file(s); 0 finding(s), 0 measure-fail(s), 0 allowlist error(s).` | `node scripts/lint-sql-gates.mjs` | `expect(res.out).toMatch(/scanned 130 file/)` at src/__tests__/lint-sql-gates.test.ts:1193 |
| `armsSeen` | `expect(armsSeen).toBe(1172);` | failing assertion | src/__tests__/mutation-annotation-parser.test.ts:1147 |
| `stepsSeen` / needles | `expect(stepsSeen).toBe(1308);` and `expect(needles.length).toBe(1308);` | failing assertion | mutation-annotation-parser.test.ts:1227, :2221 |
| corpus totals | `corpus.filesTotal).toBe(130)` (:2847, :3588), `corpus.filesAnnotated).toBe(103)` (:2954), `corpus.annotatedFiles).toHaveLength(103)` (:3651) | failing assertion | mutation-annotation-parser.test.ts |
| annotated-file roster | an alphabetical list of file names (the entry `"test_prod_prober_cadence.sql",` sits in it near :3083) | failing assertion | mutation-annotation-parser.test.ts ~:2985-3100 |
| runner floors test | `expect(totalAnchored).toBe(1172);` (:790), `"scope: FULL 103/103 annotated files"` (:1868, :3456, :3663), `"coverage: files 103/130"` (:1939, :3389), `lane-concurrency … 103 target f…` (:1891), `toContain("1172 arm lane(s) spawned")` (:2610), plus the GREEN_LOG per-file row `"  file <name>.sql: sections N / judged N / annotated N / waived 0 / biting N"` and the `biting`, `lane-invocations`, `per-arm lane time … over N arm run(s)` lines | failing assertion | src/__tests__/mutation-runner-floors.test.ts |
| gate-family meta | string keys `"scripts/mutation-floors.mjs :: FILES_FLOOR=103"` and `"…:: ARMS_FLOOR=1172"` | failing assertion | src/__tests__/gate-family-meta.test.ts:944, :946 |
| LANE-ONLY register | an object entry `{file, object, fixture, why}` per lane-only file (the `test_prod_prober_cadence.sql` entry is at :773) | failing assertion | src/__tests__/contracts/ci-anti-skip-gate.contract.test.ts |
| function snapshot | none today for this name | `npm run schema:functions` writes `supabase/schema/functions/prod_prober_dispatch.sql` | generated |
| `COMPARED_FLOOR` | `export const COMPARED_FLOOR = 150;` | `node scripts/baseline-content-drift-check.mjs` printed `functions compared 150 — MATCH 147, DRIFT 3, SNAPSHOT_MISSING 0 … findings 0` | scripts/baseline-content-drift-check.mjs:447 |
| `NAME_SET_RATCHET` | a dated `snapshot-only` row for the new name until the post-apply re-dump merges | `tsx scripts/dump-sql-functions.ts --check` | scripts/dump-sql-functions.ts (`export const NAME_SET_RATCHET`) |

Conditional rows, ONLY if the new gate declares an `ALL N ARMS EXECUTED` sentinel: `ci.yml` `SENTINEL_FLOOR=41` and `ARMS_FLOOR=643` plus its derivation table (`.github/workflows/ci.yml:4422-4423`), and the contract test that re-derives the table (`ci-anti-skip-gate.contract.test.ts`, `/SENTINEL_FLOOR=(\d+)/`), and `drift-check-scripts.test.ts` sentinel set.

Precedent diff to copy: Phase 257 SEEDHOLD commit `9a6e30391` (new migration + snapshot + new gate file) touched exactly: `scripts/baseline-content-drift-check.mjs`, `scripts/dump-sql-functions.ts`, `scripts/mutation-floors.mjs`, `src/__tests__/gate-family-meta.test.ts`, `src/__tests__/lint-sql-gates.test.ts`, `src/__tests__/mutation-annotation-parser.test.ts`, `src/__tests__/mutation-runner-floors.test.ts` [VERIFIED: `git show --stat 9a6e30391`]. SEEDHOLD was not LANE-ONLY, so the ci-anti-skip register entry is the one extra for this phase. Procedure: add the gate, run `node scripts/mutation-runner/run.mjs --parse-only`, then run the vitest files and read each new number off the failing assertion ("MEASURED off the failing assertion, never summed" is this repo's own rule). Then run the FULL runner once locally or let CI `sql-mutation` measure it.

Other gates a new gate file hits: `sql-gate-lint` seven rules (`R2-functiondef-comment-strip` applies if an arm reads `pg_get_functiondef`: strip comments first, as the 20261127130000 verify block does at `:796`); `node scripts/lint-sql-gates.mjs --self-test` for rule count. `scripts/local-stack/capability-probe.mjs` derives pg_net/vault demand from file text and excludes a file by the same line-start `-- LANE-ONLY:` marker, so a gate that names `net.http_post` or `vault.decrypted_secrets` must carry the marker or the sql-tests lane is judged INSUFFICIENT [VERIFIED: capability-probe.mjs `deriveDemand` self-test, "a LANE-ONLY file's mentions demand nothing"].

### Q1.4 Does `prod-prober.yml` / `run.mjs` behave correctly for a dispatch?

- **Contact row: yes.** `recordProberContact` runs in every non-narrowed run; narrowed (`--arm`) runs skip it. A dispatch with `arm=""` is not narrowed (`narrowed = Boolean(onlyArm)`, run.mjs:561; contact skipped only `if (narrowed || !recordContact)`, run.mjs:698). The insert is the constant `CONTACT_INSERT_SQL` (run.mjs ~`:350-358`). [VERIFIED: scripts/prod-prober/run.mjs:561, :698, `CONTACT_INSERT_SQL`]
- **Defaults on the API path:** omitted inputs take workflow defaults (`mode: probe`, `arm: ""`) [CITED: docs.github.com/en/rest/actions/workflows].
- **Issue step: yes.** Its guard is `inputs.arm == '' && steps.probe.outcome != 'skipped' && steps.probe.outputs.status != ''` and `decideIncidentAction` takes `armInput`, `mode`, `status`, `openIssue` and never the event [VERIFIED: prod-prober.yml:413; scripts/prod-prober/incident.mjs `decideIncidentAction`].
- **Exit posture: NO. See Pitfall 1.** `prod-prober.yml:360` reads `if [ "${GITHUB_EVENT_NAME:-}" = "schedule" ]; then … exit 0`; every other event falls to `exit $status` (`:366`). Scheduled runs in the last week show `conclusion: success` (measured: `gh run list --workflow prod-prober.yml --limit 6 --json event,createdAt,conclusion` returned six `schedule` runs, all `success`), which confirms the exit-0 branch is what keeps them green.
- **Input injection rule:** the workflow header states "No `github.event.*` value ever reaches a `run:` or a `script:` body. Every secret, variable and dispatch input travels through `env:`" (prod-prober.yml:58-62). The new `trigger` input must be read via an `env:` entry (`TRIGGER: ${{ inputs.trigger }}`), never inline in `run:`.
- **422 hazard:** `inputs` keys must match the workflow's declared inputs [CITED: docs.github.com/en/rest/actions/workflows]. The workflow edit must be on `main` BEFORE the live cron is scheduled, or every dispatch is rejected. Add a vitest binding that the function body's `inputs` keys are a subset of `on.workflow_dispatch.inputs` in `prod-prober.yml`.
- **Concurrency:** `concurrency: group: prod-prober, cancel-in-progress: false` (prod-prober.yml:108-110) queues one pending run; a late `schedule` fallback and the :05 dispatch cannot run in parallel.

### Q1.5 Making the destination guard falsifiable

The function takes no argument and reads no setting, so a gate cannot hand it a foreign origin. Two options:
1. **(Recommended) in-arm rewrite.** The arm takes `pg_get_functiondef('public.prod_prober_dispatch()'::regprocedure)`, `replace()`s the origin literal with a foreign host, `EXECUTE`s the result inside the rolled-back test transaction, calls it, and asserts a RAISE naming "not an allowed destination" plus zero rows in `net._lane_posts`. The twin (`RED-UNDER-M`, `edit` kind on the new migration) deletes the `IF NOT (c_origin = ANY …) THEN RAISE …` guard, so the rewritten function posts to the foreign host and the arm goes RED. This keeps origin and path as separate literals, as in the sketch. Read `pg_get_functiondef` comment-stripped if an arm asserts on its text (lint rule R2).
2. Read the destination from a new `system_settings` key. Rejected: `system_settings_admin_all` is `FOR ALL TO authenticated`, so an app-admin could point a GitHub credential at another host, which is exactly what the CHECK + re-test pair in `20261127130000` exists to prevent. Do not do this.

### Q1.6 Cron minute, manifest, cron-drift

- **Manifest minutes read** (node over `scripts/prod-prober/cron-manifest.json`, `captured_at` `2026-11-24T16:07:16.209Z`): `match_engine_cron` `0 * * * *`; `ledger_refresh_fanout` `25 * * * *`; `reconcile_dropped_enqueue_sweep` `35 * * * *`; `ops_staleness_check` `40 * * * *`; `prod_prober_cadence_check` `20 * * * *`; `retention_compute_jobs_orphaned_running` `50 * * * *`; `first_hop_enqueue_sweep` `55 * * * *`; `reap_strategy_analytics_stuck_computing` `*/15 * * * *`; daily jobs at `10 0`, `40 0`, `0 1`, `0 3`, `5 3` (`audit_log_cold_purge`, a plain `DELETE`), `10 3`, `15 3`, `20 3`, `30 3`, `0 4`. No hourly slot sits at minute 5 or 10. [VERIFIED: scripts/prod-prober/cron-manifest.json]
- **Window arithmetic:** `CRON_OBS_SQL` joins `net._http_response h ON h.created BETWEEN r.start_time AND r.start_time + interval '90 seconds'` for runs of `match_engine_cron` only (`jobname = 'match_engine_cron'`) [VERIFIED: cron-obs.mjs:214-237]. A post at :05 answers well after :01:30, so it never lands in a match-engine window. Minute 5 is safe; the cron-obs read at ~:06+ of the same run reads only prior hours' windows.
- The manifest is dated 2026-11-24 and live PROD may have moved since; the runbook's P4 (`node scripts/prod-prober/run.mjs --preflight-repoint`) is the live comparison: re-derive at go-live, do not trust this paragraph.
- **cron-drift reaction:** `compareManifest` is jobname-set equality first, so the moment `cron.schedule` succeeds PROD carries a job the manifest lacks and `cron-drift` fires on every run until the manifest is re-captured; the runbook already says so (docs/runbooks/prod-prober-cadence-go-live.md "Blast radius" item 1). Same-session re-capture then a PR for `cron-manifest.json` is mandatory. Expect one or two red hourly runs while that PR merges and say so in the runbook.
- **Wiring tests do not need a manifest edit at merge:** `prod-prober-wiring.test.ts` reads the manifest for named jobs (`MATCH_ENGINE_JOB`, `LEDGER_FANOUT_JOB`, `OPS_STALENESS_JOB`) and asserts `jobs.length > 0`; nothing counts jobs. [VERIFIED: wiring test :3239-3345]. The new command `SELECT public.prod_prober_dispatch();` carries no credential-shaped token, so `cron-secret-in-command` does not fire.
- **The five-spellings origin cross-check (20261127130000) does not interact.** It concerns `analytics_service_url` and the four listed bodies. Every in-repo mention of `net.http_post` / `c_allowed_origins` is in those four gates, fixtures or the capability probe (grep over `src`, `supabase/tests`, `scripts`, `analytics-service/tests`); nothing enumerates "all functions that call net.http_post". Safe provided the new migration does not edit that file.
- **VAC-04 / baseline:** for a NEW function name there is no PROD body to acknowledge (SEEDHOLD's migration carries no `prod-body-ack` pragma [VERIFIED: grep of `20261128120000_compute_job_seed_hold.sql`]). Expected consequences, per SEEDHOLD's own comment in `baseline-content-drift-check.mjs`: `SNAPSHOT_MISSING 1` until the post-apply re-dump (pre-authorized: "Re-dumps pre-authorized" in the founder's memory) and a dated `snapshot-only` row in `NAME_SET_RATCHET`; `COMPARED_FLOOR` 150 to 151. Also needed: `supabase/migrations/down/<ts>-rollback.sql`.

### OPSA-01 live ops (plan 04, founder-gated)

Plan the exact PROD writes as a report first (CONTEXT requires it). Candidate statements:

```sql
-- P0 marker query first (CLAUDE.md), then the founder creates the secret himself. The value is never typed by an agent.
-- Preferred: Supabase dashboard Vault UI (avoids the value in SQL-editor history) [ASSUMED]. Shape if SQL is used:
--   SELECT vault.create_secret('<paste token here>', 'github_prober_dispatch_token', 'prod-prober dispatch token');
SELECT cron.schedule('prod_prober_dispatch', '5 * * * *', $$SELECT public.prod_prober_dispatch();$$);
```

Runbook order (the ordering IS the safety property): (1) the merge lands the workflow `trigger` input and the migration; (2) founder creates the fine-grained PAT (single repository, Actions: read-and-write) and the Vault secret; (3) P4 preflight; (4) `cron.schedule`; (5) same-session manifest re-capture and PR; (6) first-tick verification; (7) measurement window.

First-tick verification (read-only, human-run): the function returns a request id, so read `net._http_response` for that id shortly after minute 5 and expect a 2xx and `timed_out` false; then `gh run list --workflow prod-prober.yml --limit 5 --json event,createdAt,conclusion` shows an `event: workflow_dispatch` run. The function also leaves **no observer row** in the recommended minimal form, so the request id is only available from `net.http_request_queue`/`net._http_response` by time; if the planner adopts Option B below the id is in `cron_runs.metadata`.

Delivered-cadence measurement protocol (SC-1; a post-go-live checkpoint, `human_needed`, cannot be closed at merge): window of at least 72 h after the first tick; two readings:
- `gh run list --workflow prod-prober.yml --limit 500 --json event,createdAt,conclusion` (the `event` field separates `schedule` from `workflow_dispatch`; limit and field names are the documented `gh` ones, untested for this volume).
- PROD, read-only, marker query first: contact gaps from `public.cron_runs` where `cron_name = 'prod_prober'`, using `lag(completed_at) OVER (ORDER BY completed_at)` for the gap, then count, median and max. Compare with hourly and with the pre-fix baseline in CONTEXT (12.9 % delivery, median 7.40 h, max 26.15 h). State the acceptance threshold in the plan before running it. [Query is an untested draft; the table and column names are quoted from `CONTACT_INSERT_SQL`.]

**Dead-token weakness (Pitfall 2) and the optional Option B.** Option A (CONTEXT default): rely on the kept 10 h 25 m watchdog. Option B: the function also INSERTs a `public.cron_runs` row (`cron_name 'prod_prober_dispatch'`, `metadata {request_id}`), and a new cron-obs step reads `net._http_response` by that id and counts non-2xx dispatches (integers only), following the `ops_staleness_check` delivery idiom [VERIFIED: 20261202160000 `delivery_cause`, join at `:334`]. Cost of B: a new SQL const in `cron-obs.mjs` (so `greenSeamCalls` 4 to 5, run.mjs:1249), a new kind and fixtures, a REMEDIES entry, and 24 `cron_runs` rows/day unpruned. **Recommendation: A in this phase, with two compensating controls written into the runbook: record the token's expiry date and a rotation reminder, and a manual first-tick check.** Put Option B to the planner as an explicit decision; do not let it creep in unscoped.

## OPSA-02 findings

### Leak sites (all opened this session)
| Site | Code | Remote text |
|------|------|-------------|
| `cron-obs.mjs:639` | `timed_out=… error_msg: ${r.errorMsg}` in the `cron-transport-error` detail | pg_net `error_msg` (`errorMsg` = psql field 6, flattened by SQL) |
| `cron-obs.mjs:650` | `Body (first 200 chars): ${r.contentHead \|\| "<empty body>"}` in `cron-non-2xx` | up to 200 characters of the response body |
| `cron-obs.mjs:673` | `carries … the unrecognised status ${status}` in `cron-body-unreadable` | `bodyStatus` returns up to 40 lowercase letters/underscores from the body (`STATUS_TOKEN = /^[a-z_]{1,40}$/`, `:399`) |

[VERIFIED: scripts/prod-prober/arms/cron-obs.mjs:633-676]

Site 3 is beyond CONTEXT's two bullets but inside OPSA-02's own text ("No `cron-obs.mjs` defect line copies remote text"). A marker test that uses a lowercase alphabetic marker will find it. **Recommendation: replace with `an unrecognised status (N characters)` (length only)**; the REMEDIES text already sends the operator to read the body through an admin session. If the founder prefers to keep the token, the test must say it deliberately excludes the 2xx path and the planner must record why. Not silently.

Other text that reaches a defect line but is not remote content: `r.runid`, `r.id` (bigint columns), `startTime`/`created` (`to_char` of timestamps), `statusCode` (integer). `contentHead` and `error_msg_flat` are already whitespace-flattened in SQL, so a TAB cannot desync the parser [VERIFIED: CRON_OBS_SQL, `regexp_replace(… '\\s+', ' ', 'g')`].

**Adjacent, report-only (not in scope unless the planner widens it):** every `measure-fail` detail interpolates `…measureFail` (e.g. `cron-obs.mjs:704, 793, 847, 874`), and `seams.mjs:222` builds it as `psql exited ${child.status}: ${redact(child.stderr)}`. That is Postgres/psql stderr from the PROD database reaching the public issue through the `❌` table, scrubbed only for known secret values. `incident.mjs` `parseLog` copies the whole table verbatim. Recommend recording it in the plan's deferred section and in REVIEW, not fixing it here (OPSA-02 names `cron-non-2xx` and `cron-transport-error`), but make the new test's scope statement explicit so a later reader does not read it as "no remote text anywhere".

### Closed tag set (planner's choice, derived)
pg_net writes `error_msg` from `curl_easy_strerror(curl_return_code)`; for a timeout it uses a detailed message from `detailed_timeout_strerror`; a rejected request stores `rejected_reason`; success leaves `error_msg` NULL [CITED: raw.githubusercontent.com/supabase/pg_net/master/src/core.c, via WebFetch summary]. Observed sample: `Couldn't connect to server` appears in `net._http_response` (pg_net issue #79 [CITED: github.com/supabase/pg_net/issues/79 via search summary]). Also: `timed_out` can stay NULL while `error_msg` reports a timeout (pg_net issue #180 [CITED via search summary]), so the classifier must read BOTH the column and the text. The exact `detailed_timeout_strerror` format string and the full libcurl strings were not retrieved this session: every sample string below is [ASSUMED]. Because the default is `other` and only the TAG is ever printed, an incomplete keyword list can mis-tag but can never leak.

Recommended pure function (export it, test it): `transportErrorTag({ timedOut, errorMsg })` returning one of the frozen set `["timeout","dns","tls","connection","other"]`:
- `timedOut === true` OR `/timeout|timed out/i` → `timeout`
- `/resolve host|could not resolve|name or service/i` → `dns`
- `/ssl|tls|certificate/i` → `tls`
- `/connect|connection|refused|reset|receiving data|sending data|returned nothing/i` → `connection`
- anything else → `other`
Order matters (timeout before connection). The detail line becomes `timed_out=t|f, tag=<tag>`. A `cron-non-2xx` line keeps `answered ${statusCode}` and may add `(body N characters)` (length only) or nothing.

### The marker-leak test (OPSA-02 acceptance)
Home: the prober self-test (`scenario(...)` in run.mjs, counted by `SELF_TEST_SCENARIOS`, which the CI workflow runs before every live probe), driven through `judgeCronObs` with synthetic rows, then end-to-end through `runProber` with `fixtureSql` so the assertion reads the printed `❌` block, because that block is what `parseLog` publishes. Each scenario:
1. Row with `statusCode: 500`, `contentHead: MARKER`, and a row with `timedOut: false, errorMsg: MARKER`, and a row with `timedOut: true, errorMsg: MARKER`.
2. Assert zero defect `.detail`, `.subject` or printed line contains `MARKER`, and that `Body (first` and `error_msg:` are absent.
3. A POSITIVE control in the same scenario: a fixture row with a benign body must still print the status code and run id (so the test cannot pass by printing nothing).
4. For site 3 (if fixed): a 2xx row whose body status is a long unrecognised token must not print it.
Use a marker that is distinctive in BOTH alphabets (one all-lowercase token for the status path, one mixed token for body/error paths).

PROOF-01: run the new scenarios against the unmodified arm first (they must go RED naming the leak), back up `cron-obs.mjs` byte-for-byte (`cp`), apply the fix, GREEN, and for the neuter direction re-introduce one leak on a copy, RED, `cp` back, `cmp`. Record the commands and output lines verbatim in the plan SUMMARY.

Wiring pins this touches: `SELF_TEST_SCENARIOS` is `export const SELF_TEST_SCENARIOS = 131;` (run.mjs:155) and `expect(SELF_TEST_SCENARIOS).toBe(131);` (prod-prober-wiring.test.ts:1971); the wiring test also asserts printed headers are numbered 1..N (`:1974-1976`). Bump both in the same edit. The header text in `run.mjs:53` ("… and — beside a defect only — the first 200 chars of a response body") and `cron-obs.mjs:63-66` ("`content` is capped at 200 characters and printed only beside a non-2xx defect (T-164.1-12)") become false and must be corrected in the same change. `CRON_OBS_SQL` itself keeps `left(coalesce(h.content, ''), 200)` AS `content_head`: the body head is still needed to read `status` and `failed`; only the PRINTING stops.

## OPSA-05 findings

### What exists (verbatim)
- `export const MATCH_BODY_FAILING = new Set(["total_failure","degraded","kill_switch_unavailable","empty_universe"]);` (cron-obs.mjs:379-384) and `export const MATCH_BODY_HEALTHY = new Set(["ok", "partial", "disabled", "no_allocators"]);` (cron-obs.mjs:396) [VERIFIED].
- `function bodyFailedCount(head)` parses whole JSON only, "For a log line only" (cron-obs.mjs:423-432); it is called at `:678` and printed as `, failed=${failedCount}` in a log line (`:679-682`).
- Header text to retire: `⚠️ ACCEPTED LIMIT (decision MATCH-ARM): \`partial\` with \`failed > 0\` is healthy by that ruling and pages nothing.` (cron-obs.mjs:81-85) and the same sentence at `:390-392`. These two are the ONLY in-source mentions of `MATCH-ARM` (grep over the repo excluding `.planning` and `node_modules`).
- Match engine return shape: every `cron_recompute` dict is `{"status", "processed", "skipped", "failed", "retention_deleted", "duration_s", "next_cursor"}` in that order: `_early_return` (analytics-service/routers/match.py:3187-3201), the mid-run kill-switch dict (`:3476-3486`), the `partial` dict (`:3518-3526`) and the final dict (`:3562-3570`) [VERIFIED: routers/match.py:3176-3215, 3465-3575]. `failed` is the FOURTH key everywhere. `partial` is decided before the ok/degraded/total_failure block and "never sees a partial run" (routers/match.py comment), so `partial` with `failed > 0` is possible; `ok` carries `failed > 0` whenever `failed <= processed` (`else: status_value = "ok"`).
- Fixture and self-test pins that assert `partial`/`ok` with failures are healthy:
  - `scripts/prod-prober/fixtures/cron-obs/ok.json` line 8: `"{\"status\":\"partial\",\"processed\":2,\"skipped\":3,\"failed\":1,\"retention_deleted\":0,\"duration_s\":1.2}"` (run 901002). **This is the GREEN base** that most other cron-obs fixtures copy; it must change (set `failed` to 0 and keep the `partial` row, so "partial with 0 failures is healthy" stays covered).
  - run.mjs self-test, scenario "cron-obs body status: ok (processed 0), partial (failed 2), disabled and no_allocators are healthy — zero defects" (`run.mjs:1910`, the failing row at `:1914`: `["partial with failed 2", '{"status":"partial","processed":3,"skipped":1,"failed":2,…}']`). Flip it: `partial`+2 and `ok`+1 move to a new RED scenario.
  - run.mjs scenario "a 200-character head cut mid-value still yields its status" (`run.mjs:~1966-1990`): `cut("ok")` builds `{"status":"ok","processed":0,"skipped":0,"failed":3,"note":"xxxx…` and asserts `judgeBody(good).length === 0` (`:1987`). Under the ruling `good` now raises the new kind (the regex reads `failed:3` off the cut head). Rebuild it so the cut `ok` head carries `failed:0` (stays green) and add a cut `partial`/`ok` head carrying `failed:3` (new kind) and a cut head ending before the `failed` key (unreadable).
  - `bodyOf(status)` helper (`run.mjs:1906`) builds `"failed":0`, fine.
  - docs: `docs/runbooks/match-engine.md` `:99` ("`disabled`, `no_allocators`, `ok` and `partial` are healthy by founder ruling") and `:475` ("`partial` with `failed > 0` is healthy by the founder's ruling (an accepted limit): the arm logs the `failed` count and pages nothing") need dated `⛔ CORRECTED` notes in this repo's house style (keep the old sentence as lineage). `CHANGELOG.md:393` states the 2026-12-01 behaviour and stays as history; the new entry says what changed.
  - `src/__tests__/prod-prober-wiring.test.ts` has no assertion about `partial`/`failed`, but it hard-pins the kind roster (below).

### The bounded extractor
`failed` sits after three fixed keys, so on a 200-character head it is readable whenever `processed` and `skipped` are not absurdly long. Implement a pure `bodyFailed(head)` returning an integer or `null`:
1. `JSON.parse` whole; accept `Number.isInteger(parsed.failed) && parsed.failed >= 0` only if `parsed.status` is a string (keeps the current behaviour for whole bodies).
2. Else a regex ANCHORED on the key order, mirroring `bodyStatus`'s anchoring (an unanchored match could read a nested foreign `"failed"`): `^\s*\{\s*"status"\s*:\s*"[a-z_]+"\s*,\s*"processed"\s*:\s*\d+\s*,\s*"skipped"\s*:\s*\d+\s*,\s*"failed"\s*:\s*(\d+)\s*[,}]`. Require a terminator after the digits so a head cut INSIDE the number (`"failed":1` with the rest missing) is `null`, not `1`.
3. Judge: for status in `{ok, partial}`, `failed === null` → `cron-body-unreadable` (never green); `failed > 0` → new kind; `failed === 0` → healthy. `disabled` and `no_allocators` come from `_early_return` with `failed: 0` hard-coded, so they stay healthy without an extractor call (and keep the existing minimal body `{"status":"disabled"}` fixtures green).
4. Print only the status token and the integer: `… body status is partial with failed=2` (the token already passes `STATUS_TOKEN`; the count is an integer). Never the head.

Pin the key order so the extractor cannot silently rot: add a vitest that reads `analytics-service/routers/match.py` and asserts that in each `cron_recompute` return dict the keys `"status", "processed", "skipped", "failed"` appear in that order (or a pytest in `analytics-service/tests/test_match_router.py` next to `TestCronResponseShape._REQUIRED_KEYS`, which pins key PRESENCE only: `assert self._REQUIRED_KEYS <= set(body)` at :1217). Presence is not order; the extractor depends on order.

### New defect kind: checklist (a partial landing is refused by every gate)
Name `cron-body-allocator-failed` (rename allowed before ship). Add ALL of, in one commit:
1. `DEFECT_KINDS` (run.mjs:189), next to `cron-body-failed` / `cron-body-unreadable` (`:208-209`).
2. The cron-obs entry's `kinds:` list (`run.mjs:~1250-1262`).
3. A red fixture mapping in the `red:` table (`run.mjs:~1288`): TWO fixtures, one kind (precedent: `no-response.json` and `no-runs.json` both map to `cron-no-observation`): `body-allocator-failed-partial.json` (partial, `failed` > 0) and `body-allocator-failed-ok.json` (ok, `failed` > 0). Each built on the (corrected) `ok.json` window with the newest run replaced, like `body-failed.json`.
4. `KIND_ASSERTIONS` entry with a literal `kind === "cron-body-allocator-failed"` (`run.mjs:~1482`). The coverage extractor reads `selfTest()`'s source for that literal.
5. `REMEDIES` entry (cron-obs.mjs REMEDIES table, `:345-368`): name the cause (a minority of allocators failed their recompute in a run that still answered `ok`/`partial`), tell the human to run the marker query then read the Railway analytics-service logs for `cron_recompute` at that time, never this prober.
6. `EXPECTED_DEFECT_KINDS` in prod-prober-wiring.test.ts (`:856`), hand-typed and sorted: insert the new name in sort position (after `cron-body-failed`? sort is lexicographic: `cron-body-allocator-failed` sorts BEFORE `cron-body-failed`). Its comment says "Twenty-two names"; the list is longer than that, so do not trust the prose count.
7. `SELF_TEST_SCENARIOS` (run.mjs:155) and the pin at wiring `:1971`, bumped by the number of scenarios added across plans 01 and 02.
8. The `ARM` kinds-isolation loop proves "nothing of the other N-1 kinds fired" (run.mjs:~1648), so the new fixtures must not trip any other kind.
The wiring gate `[164.8.3-01]` forbids `incident.mjs` and the workflow's issue step from mentioning any kind literal: do not add the new kind name to either.

### RED-first (PROOF-01) for OPSA-05
Order: (1) add the two red fixtures, the mapping, the `KIND_ASSERTIONS` entry and the flipped scenarios WITHOUT touching the arm; run `node scripts/prod-prober/run.mjs --self-test`: it must go RED naming the new kind not raised; (2) implement; GREEN; (3) neuter copy (e.g. force `failed` to read as 0), RED, `cp` back, `cmp`. Record verbatim.

### PROD base rate is unmeasured
Whether PROD's match engine routinely returns `ok`/`partial` with `failed > 0` is not known; a high base rate would page every hour and open a fresh incident issue each time a clean run closes the last. This research did not read PROD (instructed not to touch it). Before ship, a read-only measurement of the last days of `net._http_response.content` heads for `match_engine_cron` (MCP read path, marker query first) is cheap insurance; the planner should make it a pre-ship task and report the count to the founder, since the ruling is the founder's and the consequence is operational noise. [ASSUMED: base rate unknown]

## Pitfalls

### Pitfall 1: a pg_cron dispatch exits non-zero and reddens main's HEAD (BLOCKING)
**What goes wrong:** The probe step exits 0 only for `schedule`. A `workflow_dispatch` falls through to `exit $status`. `prod-prober.yml` runs on `ref: main`, so a run with any PROD defect posts a failing `probe` check on main's HEAD every hour. Railway's wait-for-CI reads that suite and skips the deploy: the 2026-06-21 deadlock recorded in the workflow's own POSTURE LINE comment (prod-prober.yml:316-340) and in `analytics-deploy-verify.yml` lines 17-24. The prober "is EXPECTED to go red" (prod-prober.yml header).
**Why it happens:** the locked body sends only `mode`, so cron and human dispatches are indistinguishable.
**How to avoid:** add `trigger` to `on.workflow_dispatch.inputs` (type `string`, default `""`), pass it via `env: TRIGGER: ${{ inputs.trigger }}` on the probe step, and extend the posture condition so `schedule` OR `TRIGGER = pg_cron` exits 0 with the existing `::warning::`. A human dispatch keeps its truthful exit code.
**Pins that move (edit them, do not dodge them):** `prod-prober-wiring.test.ts:456` locates `if [ "${GITHUB_EVENT_NAME:-}" = "schedule" ]`; `:482-525` pin `toContain('if [ "${GITHUB_EVENT_NAME:-}" = "schedule" ]; then')`, the single permitted `exit 0` inside the guard, and a CALIBRATION mutant replacing that exact line with `if true; then`. Two ways: change the condition and update these pins plus the calibration needles (preferred, honest), or add a preceding line that normalises a variable and leaves the pinned `if` byte-intact (rejected: it hides the change from the pin). Either way `softeningOffenders` must still allow exactly one guarded `exit 0`. Also keep `inputs.arm == ''` pins (`:715, :758-773`) and the `schedule` region's five figure strings (`"27 % delivery"`, `"3.28 h"`, `"7.13 h"`, `"2026-09-18"`, `"164.1.1"`, wiring `:2001-2005`) inside the text between `\n  schedule:\n` and `\n  workflow_dispatch:`; keep `- cron: "0 * * * *"` (`hourlyCron` regex, wiring `:289, :656`).
**Warning signs:** a red `probe` check on main's HEAD from a `workflow_dispatch` run; a skipped Railway deploy while the prober is red.
**Alternative without a new input:** key the posture on `inputs.arm == '' && inputs.mode == 'probe'`. It softens human full-run dispatches too, which the existing pin explicitly refuses.

### Pitfall 2: a dead token silently restores the pre-fix cadence
**What goes wrong:** the fallback `schedule:` keeps writing contact rows at roughly the pre-fix rate. A 401/403/404 from GitHub (fine-grained tokens carry an expiry; the exact options are [ASSUMED]) leaves only fallback contacts, so the 10 h 25 m ceiling trips about as often as it did before this phase (10 gaps over 10 h 25 m in 30 days) instead of within hours. The failed dispatch itself is invisible (`net.http_post` is async, `cron.job_run_details` reads `succeeded`; cron-obs's own header says so).
**How to avoid:** runbook records the token expiry and a rotation date as a founder step; first-tick verification reads the response; the planner decides on Option B above. Name the residual in the CHANGELOG notes either way.

### Pitfall 3: the workflow must carry the new input BEFORE the cron is live
GitHub rejects `inputs` keys the workflow does not declare. Order in the runbook is part of the design (see OPSA-01 live ops). Add a vitest binding (function-body `inputs` keys ⊆ workflow inputs; URL path file name exists under `.github/workflows/`).

### Pitfall 4: `ok.json` is the shared GREEN base
Editing it changes every fixture built from it. Change only the `partial` row's `failed` to 0, then run the whole self-test; the isolation loop proves each red fixture raises only its own kind.

### Pitfall 5: the sentence-level docs rot
`CLAUDE.md` and this repo record a long history of prose that drifted after a code change. Correct, in the same PR: `cron-obs.mjs` header `:63-66`, `:81-85`, `:386-395`; `run.mjs:53`; `docs/runbooks/match-engine.md` at the two sites; the `prod-prober.yml` schedule comment ("The observer … belongs on PROD's own pg_cron", `:82-88`) so it states pg_cron dispatch is now the primary trigger and the schedule is a fallback; `docs/runbooks/prod-prober-cadence-go-live.md` gets a pointer to the new runbook. That runbook's sentence about the `Production` environment's human reviewer gate is already stale (CLAUDE.md records the gate was removed 2026-09-23); do not copy it into the new runbook.

### Pitfall 6: the `trigger` value is attacker-reachable only by write-access users
Anyone who can dispatch the workflow can set `trigger=pg_cron` and make a red run exit 0. It affects an exit code only, not issue filing; accept and say so.

### Pitfall 7: `--include`-style grep for a count
Always `grep -a`; and "every `net.http_post` caller" claims need the full list: this research found the four gates plus fixtures plus the capability probe, and no census enumerating callers. Do not add one.

## Code Examples

### Posture condition (shape only; pins must be updated with it)
```bash
# in the probe step's run: block; TRIGGER arrives via env, never inline
if [ "${GITHUB_EVENT_NAME:-}" = "schedule" ] || [ "${TRIGGER:-}" = "pg_cron" ]; then
  if [ "$status" -ne 0 ]; then
    echo "::warning::prod-prober reported $status-status defect(s); the P1 issue is the signal. …"
  fi
  exit 0
fi
exit $status
```

### Extractor + judge (OPSA-05 shape)
```js
// Source: derived from scripts/prod-prober/arms/cron-obs.mjs bodyStatus/bodyFailedCount
const FAILED_RE = /^\s*\{\s*"status"\s*:\s*"[a-z_]+"\s*,\s*"processed"\s*:\s*\d+\s*,\s*"skipped"\s*:\s*\d+\s*,\s*"failed"\s*:\s*(\d+)\s*[,}]/;
export function bodyFailed(head) {
  const text = String(head || "");
  try {
    const p = JSON.parse(text);
    if (p && typeof p === "object" && typeof p.status === "string")
      return Number.isInteger(p.failed) && p.failed >= 0 ? p.failed : null;
  } catch { /* a 200-char cap can cut mid-token */ }
  const m = text.match(FAILED_RE);
  return m ? Number.parseInt(m[1], 10) : null;
}
```

### Gate twin shape (copy from the existing gate)
```sql
-- RED-UNDER-M: {"arm":"D5","apply":[{"kind":"edit","file":"supabase/migrations/<ts>_prod_prober_dispatch.sql","find":"<the guard line>","replace":"<the same line with the IF neutered>","occurrences":1}]}
-- every identity carries a digit (sectionOfIdentity collapses `-SUFFIX` only after a digit)
```
[VERIFIED: supabase/tests/test_prod_prober_cadence.sql arms G1/S1 twins and the "WHY EVERY IDENTITY CARRIES A DIGIT" header]

## Recommended gate arms for `test_prod_prober_dispatch.sql`
| Arm | Asserts | Twin neuters |
|-----|---------|--------------|
| D1 | one post; exact url; body equals the exact jsonb; headers `Authorization`=`Bearer <seeded>`, `Accept`, `X-GitHub-Api-Version`, `User-Agent`, `Content-Type`; returns non-NULL bigint | change the path literal / drop a header |
| D2 | absent secret: RAISE naming `github_prober_dispatch_token`, `net._lane_posts` empty | remove the NULL/blank guard |
| D3 | whitespace-only token (space, tab, CR, LF) refused, zero posts (K1 shape) | narrow `btrim` set to spaces |
| D4 | duplicate secret refused by name (drop the stand-in's PK inside the arm first) | delete the `v_cnt > 1` RAISE |
| D5 | foreign origin refused via the in-arm rewrite (Q1.5); the RAISE never echoes the origin | delete the destination guard |
| D6 | no handler swallows: replace `net.http_post` in-arm with a raising stub and assert the function raises, not returns | wrap the post in `EXCEPTION WHEN OTHERS THEN RETURN NULL` |
| D7 | embedded newline in the token refused / trailing newline trimmed (if the recommended hardening ships) | remove the check |
| D8 | catalogue: `prosecdef`, pinned `search_path`, `aclexplode` owner-only EXECUTE, `has_function_privilege` false for anon/authenticated/service_role | add a `GRANT` |
Arms D2-D4 follow the existing gate's vacuity-guard pattern (a SETUP step is a guard, not separately twinned). Each RED-UNDER-M `find` string must occur exactly `occurrences` times in the migration; keep prose comments from containing a twin's needle.

## State of the Art

| Old Approach | Current Approach | When Changed | Impact |
|--------------|------------------|--------------|--------|
| GitHub `schedule:` as the prober trigger | PROD pg_cron dispatch + schedule fallback | this phase | delivery follows PROD's clock; fallback may duplicate runs, which concurrency serialises |
| `partial` with `failed > 0` healthy (MATCH-ARM, 2026-12-01 ruling) | pages as a named defect | this phase (founder 2026-12-07) | reverses `cron-obs.mjs:81-85`, `:386-395`, and two runbook sentences |
| Dispatch API 204-only | 204 by default, 200 + run ids with `return_run_details` | 2026-02-19 | do not assert a specific 2xx |

## Assumptions Log

| # | Claim | Section | Risk if Wrong |
|---|-------|---------|---------------|
| A1 | PROD's installed pg_net sets `User-Agent: pg_net/<ver>` by default | OPSA-01 Q1.1 | None if the explicit header ships (recommended); otherwise GitHub 403/rejects |
| A2 | The libcurl/pg_net error strings used for tag keywords (`Couldn't resolve host name`, `Timeout …`, `SSL …`, `Could not connect …`) | OPSA-02 tag set | Mis-tagging only; default `other`, nothing leaks |
| A3 | Fine-grained PAT expiry options and that a dead token yields 401 | Pitfall 2 | Detection design in the runbook; founder confirms token settings |
| A4 | Supabase dashboard Vault UI avoids the secret value entering SQL-editor history | OPSA-01 live ops | Founder chooses the entry path; no code impact |
| A5 | The minimal lane setup list for the new gate (`01`, `07`, `32`, `34` + migration) | Q1.2 | Gate fails to apply; found at first lane run |
| A6 | PROD base rate of `ok`/`partial` with `failed > 0` is low | OPSA-05 | Hourly paging noise; measure before ship |
| A7 | Local PG 18.6 lane run behaves like CI's lane (CI version not re-read) | Validation | A local green may differ from CI `sql-mutation`; CI is the arbiter |
| A8 | `gh run list --limit 500` returns enough history for a 72 h window | OPSA-01 measurement | Use `--created` filter or paginate |

## Open Questions

1. **`trigger` input vs the locked body.**
   - Known: the body in CONTEXT cannot make a dispatched run exit 0.
   - Unclear: whether the coordinator treats adding an input as within the ruling.
   - Recommendation: add it; state it in the plan as a consequence of the ruling, and the founder sees it in the phase report.
2. **Option A vs B for dispatch-failure visibility.** Recommend A plus runbook controls; B is a separately sized plan. Planner decides.
3. **Site 3 (`:673`) and the `measure-fail` psql-stderr path.** Recommend fixing site 3 (length only) and recording the stderr path as deferred, both stated in the plan.
4. **Acceptance threshold for SC-1.** The ceiling is kept (ruling). The plan must state the measured-window acceptance (for example, a contact in every hour of a 72 h window or each miss explained) before the measurement runs.
5. **Posture alternative.** If the founder objects to an input, the fallback is the arm/mode key (softens human dispatches, contradicts an existing pin).

## Environment Availability

| Dependency | Required By | Available | Version | Fallback |
|------------|------------|-----------|---------|----------|
| node | prober self-test, runner, vitest | yes | v25.8.1 | none needed |
| psql / pg_ctl / initdb | local pg-lane mutation runs | yes | 18.6 | CI `sql-mutation` (the arbiter); `scripts/pg-lane/README.md` resolves `pg_ctl` on PATH first |
| docker | not required by this phase | yes | 29.9.2 | Docker cleanup rule applies if used |
| supabase CLI | not required (migrations auto-apply on merge) | yes | present | none needed |
| gh | `gh run list` measurement | yes | authenticated (a read returned data) | GitHub API |
| PROD / TEST | not touched in research | n/a | n/a | live ops are founder-gated |

**Missing dependencies with no fallback:** none.
pg_cron on the local lane was not probed; `node scripts/mutation-runner/run.mjs --file <gate>` is the first Wave 0 check, and `scripts/pg-lane/install-pg-cron-macos.sh` exists if the lane lacks it. [ASSUMED]

## Validation Architecture

### Test Framework
| Property | Value |
|----------|-------|
| Framework | vitest (`npm test` = `vitest run`); prober self-test (`node scripts/prod-prober/run.mjs --self-test`); SQL mutation runner (`node scripts/mutation-runner/run.mjs`) |
| Config file | `vitest.config.ts`; runner grammar in `scripts/mutation-runner/GRAMMAR.md` |
| Quick run command | `node scripts/prod-prober/run.mjs --self-test` (0.2 s measured) |
| Full suite command | `npx vitest run src/__tests__/prod-prober-wiring.test.ts src/__tests__/prod-prober-incident.test.ts src/__tests__/mutation-annotation-parser.test.ts src/__tests__/mutation-runner-floors.test.ts src/__tests__/lint-sql-gates.test.ts src/__tests__/gate-family-meta.test.ts src/__tests__/contracts/ci-anti-skip-gate.contract.test.ts` plus `node scripts/mutation-runner/run.mjs --file supabase/tests/test_prod_prober_dispatch.sql` plus `node scripts/lint-sql-gates.mjs` |

### Phase Requirements to Test Map
| Req ID | Behavior | Test Type | Automated Command | File Exists? |
|--------|----------|-----------|-------------------|-------------|
| OPSA-01 | function posts exact url/headers/body; refuses absent, blank, duplicate, foreign-origin; swallows nothing; owner-only ACL | SQL gate, twinned | `node scripts/mutation-runner/run.mjs --file supabase/tests/test_prod_prober_dispatch.sql` | Wave 0 (new) |
| OPSA-01 | cron-minute and workflow-input bindings (body inputs ⊆ workflow inputs; URL file exists; minute 5 not in the match window) | vitest | `npx vitest run src/__tests__/prod-prober-dispatch-wiring.test.ts` | Wave 0 (new) |
| OPSA-01 | dispatched run keeps exit-0 posture; human dispatch keeps `exit $status` | vitest pins | `npx vitest run src/__tests__/prod-prober-wiring.test.ts -t "softens"` | edit existing (:456, :482-525) |
| OPSA-01 | delivered cadence over a stated window vs hourly | live measurement | `gh run list …` + PROD read-only contact gaps | post-go-live checkpoint, `human_needed` |
| OPSA-02 | no marker reaches any defect line (body, error_msg, 2xx status token) | self-test scenario + e2e through `runProber` | `node scripts/prod-prober/run.mjs --self-test` | Wave 0 (new scenarios) |
| OPSA-05 | `partial`/`ok` with `failed > 0` raises the new kind; unreadable `failed` is unreadable; `failed:0` is green | self-test scenarios + 2 red fixtures | `node scripts/prod-prober/run.mjs --self-test` | Wave 0 (new fixtures) |
| OPSA-05 | `failed` is the 4th key in every `cron_recompute` dict | vitest or pytest | `npx vitest run …` / `cd analytics-service && pytest tests/test_match_router.py -k Cron` | Wave 0 (new pin) |

### Sampling Rate
- **Per task commit:** `node scripts/prod-prober/run.mjs --self-test`; for the SQL plan `node scripts/mutation-runner/run.mjs --file supabase/tests/test_prod_prober_dispatch.sql`.
- **Per wave merge:** the vitest set above plus `node scripts/lint-sql-gates.mjs`, `node scripts/mutation-runner/run.mjs --parse-only`, `node scripts/baseline-content-drift-check.mjs`, `npm run schema:functions:check`.
- **Phase gate:** full suite green and CI `sql-mutation` FULL green before `/gsd-verify-work`; verification status stays `human_needed` until the post-go-live measurement exists (the repo's `drift_subjects` / `verified_at_sha` frontmatter rule applies; never `covered_digest`).

### PROOF-01 recipe (every gate RED first, then restored byte-exact)
For each gate (SQL arms D1-D8, wiring pins, self-test scenarios, fixtures): (1) `cp <file> <scratchpad>/<file>.bak`; (2) apply the neuter edit; (3) run the command, record the RED line naming the arm; (4) `cp` the backup back and `cmp` it to the file; (5) run again, record GREEN. Never `git checkout/restore/stash` on uncommitted work. SQL twins are executed by the runner (`RED-UNDER-M`), so the RED line is the runner's `RED (identity ok)` row per arm.

### Wave 0 Gaps
- [ ] `supabase/tests/test_prod_prober_dispatch.sql` (LANE-ONLY, twinned, no sentinel).
- [ ] `src/__tests__/prod-prober-dispatch-wiring.test.ts` (new bindings).
- [ ] Two red fixtures + `ok.json` correction; new self-test scenarios; `SELF_TEST_SCENARIOS` and pin bumps.
- [ ] Key-order pin on `routers/match.py` return dicts.
- [ ] Census moves (Q1.3 table), each read off its failing assertion.

## Security Domain

### Applicable ASVS Categories
| ASVS Category | Applies | Standard Control |
|---------------|---------|-----------------|
| V2 Authentication | no (no user auth path) | n/a |
| V3 Session Management | no | n/a |
| V4 Access Control | yes | owner-only EXECUTE on the SECDEF function; `aclexplode` + `has_function_privilege` in the verify block and arm D8; Vault read inside the function only |
| V5 Input Validation | yes | the workflow `trigger` input read only via `env:`; the bounded anchored extractor; the closed tag set |
| V6 Cryptography / secrets | yes (secret management) | token lives only in Vault; never in tracked text, a RAISE, a log or an issue |
| V7 Error handling and logging | yes | RAISE text names the secret, never its value or the destination value; defect lines carry tags and integers only |
| V14 Configuration | yes | fine-grained PAT, single repository, Actions write only; expiry recorded |

### Known Threat Patterns
| Pattern | STRIDE | Standard Mitigation |
|---------|--------|---------------------|
| Credential posted to an attacker host | Information disclosure | constant URL, equality allow-list, catalogue verify, no settings-driven destination (Q1.5 option 2 rejected) |
| Token over-scope (Actions write dispatches any `workflow_dispatch` workflow in the repo) | Elevation of privilege | single-repository fine-grained PAT, short expiry, rotation date in the runbook; state the blast radius |
| Token readable in `net.http_request_queue` by any pg_net-capable role | Information disclosure | accepted platform property [CITED: supabase.com/kb/troubleshooting/database-roles-can-read-request-headers-queued-by-pg_net]; limit pg_net grantees; document |
| Remote text copied into a public issue | Information disclosure | OPSA-02 tags only; marker test through the published log path |
| Header injection via a pasted token | Tampering | trim + refuse embedded CR/LF (recommended hardening, arm D7) |
| Workflow input injected into a shell | Tampering | `env:` indirection only (workflow header rule) |
| Secret echoed in RAISE / `cron.job_run_details.return_message` | Information disclosure | name-only messages, same rule as the sibling functions (T-161.1-10) |
| Public-repo leakage of the token or PROD ids | Information disclosure | no value anywhere tracked; repo owner/name is already public; runbook uses placeholders |
| Silent regression to the old cadence on token death | Repudiation / availability | Pitfall 2 controls |

## Project Constraints (from CLAUDE.md)

- Migrations auto-apply to TEST then PROD on merge with NO human stop: every review (migration-reviewer, rls-policy-auditor) happens before the merge. Do not write the live `cron.schedule` in the migration.
- Marker query before any statement that writes to PROD/TEST; `current_database()` proves nothing; PROD writes are reported as a plan first (CONTEXT).
- Before `CREATE OR REPLACE`, re-base on the latest definition across all migrations. This phase adds a NEW name (`CREATE FUNCTION`); it must not edit `20261127130000`.
- New SQL gate files and arms move several censuses: enumerated in Q1.3; read each number off the failing assertion; floors via `scripts/mutation-floors.mjs` symbols, never restated prose.
- No `[skip ci]`-class tokens in any commit message or PR body, not even to deny them.
- CHANGELOG entry per ship, written before the push, same commit as the VERSION bump (`VERSION` and `package.json` byte-equal 4-digit strings; never `npm version`); name any TODOS entries closed. `TODOS.md` holds open work only: this phase has no open TODOS id (grep of `TODOS.md` for `PROBER-CADENCE`, `PROBER-ALERT-DELIVERY`, `PGCRON-LIVENESS` returned nothing), so nothing to delete; `[PGCRON-LIVENESS-UNWATCHED-01]` stays the named residual in prose only. LOW/Info review survivors are not booked in `TODOS.md`.
- Public repo with `.planning/` tracked: no secrets, PROD ids, home paths, emails. A ship branch must change nothing under `.planning`.
- Completion is historical; use `verified_at_sha` + `drift_subjects`; never `covered_digest`/`covered_files`; never put `TODOS.md`, `CHANGELOG.md`, `VERSION`, `package.json` in `drift_subjects`.
- Never quote a credential-shaped literal in CHANGELOG prose (gitleaks scans the squash commit). The test markers for OPSA-02 must not look like credentials.
- No AI authorship trailers in commits (founder memory 2026-10-20) even though the harness reminder offers them; the user's own instruction takes precedence.
- AGENTS.md: this Next.js has breaking changes, read `node_modules/next/dist/docs/` before writing Next code. This phase touches no Next code.
- gsd-tools handlers: `git diff` after every handler run; hygiene rules 6d/6e/7 guard ROADMAP/STATE shape.
- Agent gates include mypy for analytics-touching work: if the key-order pin is written as a pytest, run mypy strict.

## Sources

### Primary (HIGH confidence, in-repo, opened this session)
- supabase/migrations/20261127130000_cron_destinations_exact.sql (`:128-405`, `:722-825`)
- supabase/tests/test_prod_prober_cadence.sql (header, arms G1/S1, setup list)
- scripts/pg-lane/fixtures/32-fixture-vault-stand-in.sql, 33-fixture-cron-runs.sql, 34-fixture-pg-net-stand-in.sql
- scripts/prod-prober/arms/cron-obs.mjs (`:1-900`), scripts/prod-prober/run.mjs (`:150-240`, `:300-470`, `:1235-1500`, `:1780-2010`), scripts/prod-prober/incident.mjs, scripts/prod-prober/seams.mjs (`:205-230`)
- .github/workflows/prod-prober.yml (whole), scripts/prod-prober/cron-manifest.json, scripts/prod-prober/fixtures/cron-obs/*.json
- src/__tests__/prod-prober-wiring.test.ts (`:440-530`, `:846-915`, `:1981-2060`, `:2520-2640`, `:3225-3345`), src/__tests__/contracts/ci-anti-skip-gate.contract.test.ts, src/__tests__/mutation-annotation-parser.test.ts, mutation-runner-floors.test.ts, lint-sql-gates.test.ts, gate-family-meta.test.ts
- scripts/mutation-floors.mjs, scripts/baseline-content-drift-check.mjs, scripts/dump-sql-functions.ts, scripts/local-stack/capability-probe.mjs
- analytics-service/routers/match.py (`:3176-3215`, `:3465-3575`)
- docs/runbooks/prod-prober-cadence-go-live.md, docs/runbooks/match-engine.md
- `git show --stat 9a6e30391` (Phase 257 SEEDHOLD census precedent); commands run: `node scripts/mutation-runner/run.mjs --parse-only`, `node scripts/lint-sql-gates.mjs`, `node scripts/baseline-content-drift-check.mjs`, `node scripts/prod-prober/run.mjs --self-test`, `gh run list --workflow prod-prober.yml --limit 6 --json event,createdAt,conclusion`

### Secondary (MEDIUM confidence, official docs, fetched via WebFetch summaries)
- https://docs.github.com/en/rest/actions/workflows (dispatch endpoint, body, inputs defaults)
- https://docs.github.com/en/rest/authentication/permissions-required-for-fine-grained-personal-access-tokens (Actions: write)
- https://docs.github.com/en/rest/using-the-rest-api/getting-started-with-the-rest-api (User-Agent, Accept, version header)
- https://docs.github.com/en/rest/about-the-rest-api/api-versions (2022-11-28 supported to 2028-03-10)
- https://blog.github.com/changelog/2026-02-19-workflow-dispatch-api-now-returns-run-ids/ (204 default; `return_run_details`)
- https://supabase.com/kb/troubleshooting/database-roles-can-read-request-headers-queued-by-pg_net
- https://raw.githubusercontent.com/supabase/pg_net/master/src/core.c (User-Agent, `error_msg` derivation; master, not PROD's version)

### Tertiary (LOW confidence)
- pg_net issues #79 and #180 via search summaries (sample `error_msg`; `timed_out` NULL with a timeout message); libcurl strings from training knowledge (A2).

## Metadata

**Confidence breakdown:**
- Standard stack / mechanics: HIGH. Every in-repo claim cites a file opened this session.
- Architecture: HIGH for the function shape and the posture finding (the exit branch and its pins were read); MEDIUM for GitHub/pg_net external behaviour.
- Pitfalls: HIGH for 1, 3, 4, 5 (read in code); MEDIUM for 2 (token expiry specifics assumed).

**Research date:** 2026-12-07
**Valid until:** 2026-12-14 (the census numbers move with every merged SQL gate or migration; re-read them at plan time)
