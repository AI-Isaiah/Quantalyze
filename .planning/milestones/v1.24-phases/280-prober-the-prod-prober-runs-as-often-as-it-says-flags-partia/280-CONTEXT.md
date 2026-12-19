# Phase 280: PROBER — the prod-prober runs as often as it says, flags partial match runs, and copies no remote text into public issues - Context

**Gathered:** 2026-12-07
**Status:** Ready for planning

<domain>
## Phase Boundary

Three requirements, one instrument (`scripts/prod-prober/`, `.github/workflows/prod-prober.yml`):

- **OPSA-01:** the prober's delivered cadence matches the hourly cadence it declares. Per the founder ruling below, PROD's own `pg_cron` starts the run through GitHub's `workflow_dispatch` API instead of relying on GitHub's best-effort `schedule:`. The existing PROD-side contact watchdog (`public.prod_prober_cadence_check()`, ceiling `c_contact_ceiling` = 10 h 25 m, PROD `cron.job` `prod_prober_cadence_check` at `20 * * * *`) stays as the gap detector and alarm.
- **OPSA-02:** no `cron-obs` defect line copies remote text into a public issue (`cron-non-2xx` body excerpt and `cron-transport-error` `error_msg` become tags, days and counts).
- **OPSA-05:** a match-engine run answering `ok` or `partial` with `failed > 0` raises a named prober defect (founder ruling below), reversing the Phase 246 MATCH-ARM accepted limit.

Out of scope: changing the match engine's own status derivation in `analytics-service/routers/match.py`; watching PROD `pg_cron`'s own liveness (`[PGCRON-LIVENESS-UNWATCHED-01]` stays the named residual); handling the GitHub token value (the founder creates and stores it).

</domain>

<decisions>
## Implementation Decisions

### Founder rulings (2026-12-07, via AskUserQuestion, relayed by the coordinator)
- OPSA-01: "Trigger from PROD pg_cron (Recommended)". PROD's hourly pg_cron calls GitHub's `workflow_dispatch` API for `prod-prober.yml`. The 10 h 25 m ceiling (`c_contact_ceiling`) is KEPT unchanged. The founder creates a fine-grained GitHub token (this repository only, Actions: write) and stores it in PROD Vault; no agent ever handles the token value. `api.github.com` is added to the allowed-destinations check. The new cron row and the cron-manifest re-capture go through the migration/runbook path, and any hand PROD write is reported as a plan before it is done. — **Reversibility:** costly — a new PROD Vault secret, a new SECURITY DEFINER function posting a credential off-database, and a new live `cron.job` row the cron-drift oracle must carry.
- OPSA-05: "Any failure, partial and ok (Recommended)". Any `partial` OR `ok` match-engine run with `failed > 0` raises a named prober defect (a paging defect in the public issue, not a log line). — **Reversibility:** costly — reverses decision MATCH-ARM (Phase 246) in the arm header, `MATCH_BODY_HEALTHY` and their pins.

### OPSA-01 shape (follows from the ruling)
- Migration ships the callable only: a new SECURITY DEFINER function (working name `public.prod_prober_dispatch()`) that reads the Vault secret, refuses a missing / blank (space, tab, CR, LF) / non-unique secret by RAISE, and posts with `net.http_post` to the one exact URL `https://api.github.com/repos/<owner>/<repo>/actions/workflows/prod-prober.yml/dispatches` with body `{"ref":"main","inputs":{"mode":"probe"}}`. The destination guard is EQUALITY against a constant allow-list holding exactly the GitHub origin (and the loopback discard literal `http://127.0.0.1:9` only if the lane needs it), the same shape and refusal wording as `c_allowed_origins` in `20261127130000_cron_destinations_exact.sql`. No exception handler swallows a post failure. Owner-only EXECUTE, `SET search_path`, per this repo's SECDEF hardening. — **Reversibility:** costly — forward migration auto-applies to TEST then PROD on merge with no human stop.
- Vault secret name: `github_prober_dispatch_token`. Founder steps (token scopes, Vault statement shape without the value) go in the runbook and in the phase report. — **Reversibility:** costly — the founder creates it once.
- Live `cron.schedule(...)` is NOT in the migration. It is a runbook-driven live op (precedent: `docs/runbooks/prod-prober-cadence-go-live.md`, Phase 164.1.1), with the `scripts/prod-prober/cron-manifest.json` re-capture as a step of the same session. The plan reports the exact PROD write before it is run.
- The dispatch minute must stay outside `CRON_OBS_SQL`'s 90-second response window after `match_engine_cron` (`0 * * * *`), otherwise GitHub's empty 204 body is attributed to a match-engine run and reads `cron-body-unreadable`. Working choice: minute 5 (`5 * * * *`), so the run's contact lands before the cadence check at minute 20. Re-derive from the manifest at plan time.
- Post-go-live: the delivered cadence is re-measured over a stated window (both `gh run list` and the PROD `cron_runs` contact rows) and compared with hourly. Pre-fix baseline, measured 2026-12-07: 2026-11-07..12-07 94 scheduled runs over 729.3 h (12.9 %), median gap 7.40 h, max 26.15 h, 10 gaps over 10 h 25 m; 2026-11-30..12-07 16 runs over 173.5 h (9.2 %), median 8.64 h, max 26.15 h. PROD `prod_prober_cadence_check` recorded stale ticks 2/9/14/14/7 on 2026-11-30..12-04 — the alarm already fires; what is missing is delivery.

### OPSA-02 shape
- `cron-non-2xx` keeps status code, run id, day/time and counts; the `Body (first 200 chars)` excerpt is removed (at most a body LENGTH or a fixed lowercase tag). `cron-transport-error` replaces `error_msg` with a tag from a closed set (e.g. `timeout`, `connection`, `dns`, `tls`, `other`), never the remote string.
- A test feeds a remote body and an error string carrying a distinctive marker through the arm and fails if the marker reaches any defect line.

### OPSA-05 shape
- New named defect kind (working name `cron-body-allocator-failed`) for `ok` or `partial` with `failed > 0`; it prints only the status token and integers. `MATCH_BODY_HEALTHY` and the arm header stop calling `partial`/`ok` with failures healthy.
- `failed` is read by a bounded extractor that works on the 200-char head (it is the fourth key of every `cron_recompute` dict), not only by full `JSON.parse`. An `ok`/`partial` body whose `failed` count cannot be read is `cron-body-unreadable` — never green.
- Fixture with `partial` + `failed > 0` (and one with `ok` + `failed > 0`) shown RED on today's arm first (PROOF-01).

### Decided autonomously
- [OPSA-01] Q: "Keep GitHub's `schedule:` trigger beside the pg_cron dispatch?" → Selected: "Keep it as a best-effort fallback, with the header comment saying PROD pg_cron is the primary trigger" — removing a trigger line later is a one-line workflow edit.
- [OPSA-01] Q: "How does a failing dispatch (401/403/404 from GitHub) surface?" → Selected: "The kept 10 h 25 m contact watchdog is the backstop; the planner may add a named cron-obs step over dispatch responses if it fits the existing response-reading idiom" — additive prober code, no schema.
- [OPSA-02] Q: "Exact tag vocabulary for transport errors" → Selected: "A small closed set chosen by the planner from what pg_net's error_msg actually carries" — internal strings in one arm.
- [OPSA-05] Q: "Defect kind name" → Selected: "cron-body-allocator-failed (planner may rename before ship)" — a string in one arm and its tests.

### Resolved after research (2026-12-07, phase agent)
- The pg_cron dispatch carries a new `workflow_dispatch` input `trigger` (body `{"ref":"main","inputs":{"mode":"probe","trigger":"pg_cron"}}`), read through `env:` only, and the POSTURE LINE (`prod-prober.yml` ~:360, exit 0 only on `schedule`) extends to `schedule` OR `trigger == pg_cron`. Without it an hourly dispatch on main would put a red `probe` check on main's HEAD and recreate the Railway wait-for-CI deadlock the POSTURE LINE exists to prevent. This is a consequence of the OPSA-01 ruling, not a new decision. The workflow edit ships (on main) before the cron goes live, because GitHub rejects undeclared inputs. — **Reversibility:** costly — pins in `src/__tests__/prod-prober-wiring.test.ts` and the live function body must agree.
- Dead-token visibility: Option A. The kept 10 h 25 m contact watchdog is the alarm when dispatch fails (401/403/404); the runbook records the token's expiry date and reads the first tick's `net._http_response` status. No observer-row/delivery_cause step this phase.
- OPSA-02 includes the third leak site `cron-obs.mjs:673` (`the unrecognised status ${status}`, up to 40 body characters): print length/shape only. The `measure-fail` psql-stderr path (`seams.mjs:222`) is outside OPSA-02's named kinds and is recorded as deferred, not fixed.
- SC-1 acceptance, stated before measuring: over a window of at least 48 h starting after go-live, PROD `cron_runs` `prod_prober` contacts are at least 90 % of hourly ticks and no contact gap exceeds 2 h. The 10 h 25 m alarm stays the alert threshold (founder ruling).
  - ⛔ Measured 2026-12-18 (280-07-SUMMARY): coverage 98.9 %, max gap 2 h 00 m 06.7 s, a miss by 6.7 s. Founder ruling 2026-12-19 (AskUserQuestion): "Accept as exception (Recommended)". The 2 h 00 m 06.7 s gap on 2026-12-15 from 13:05:35Z to 15:05:42Z is a named provider-maintenance exception. Supabase scheduled maintenance failed the 14:05Z run at "Link Supabase", and the dispatch itself fired. SC-1 closes on 98.9 % delivery. The bar is not changed: any later gap over 2 h is a miss.
- OPSA-05 base rate: PROD `net._http_response` keeps about 6 h; on 2026-12-07 its window held 3 `ok` and 3 `partial` match-engine responses, all with failed = 0. No longer history exists in PROD (`cron_runs` has no match-engine rows). Paging on any failure is the founder's ruling regardless.

### Founder ruling 3 (2026-12-07, via AskUserQuestion, relayed by the coordinator): "Revoke before go-live (Recommended)"
- A migration revokes SELECT on `net.http_request_queue` and `net._http_response` from anon and authenticated, and from service_role if nothing reads them (measure with a code grep plus PROD reads first). It must land and be verified on PROD before the GitHub token goes into Vault. Part of the review fixer round; the migration needs migration-reviewer and rls-policy-auditor clean. — **Reversibility:** costly — grants on an extension's tables on PROD.
- ⚠️ MEASURED 2026-12-07 on PROD (Supabase MCP, marker query first), BEFORE writing the migration: both tables are owned by `supabase_admin` and part of extension `pg_net` 0.20.0, and their ACL is `{supabase_admin=arwdDxtm/supabase_admin,=arwdDxtm/supabase_admin}` — ALL privileges granted to PUBLIC, not to anon/authenticated by name. Migrations run as `postgres`, which is not superuser, not a member of `supabase_admin`, and holds no grant option on them. So `REVOKE ... FROM anon, authenticated` is a no-op (they hold nothing by name), and `REVOKE ... FROM PUBLIC` by `postgres` is refused with only a WARNING ("no privileges could be revoked") — a silent no-op on PROD. Also every `net.http_*` function is SECURITY INVOKER owned by `supabase_admin`, so the PUBLIC INSERT on `http_request_queue` is what lets our own SECDEF ticks (owned by `postgres`) enqueue; the prober reads `_http_response` as `postgres` through the same PUBLIC grant. Code readers found: `scripts/prod-prober/arms/cron-obs.mjs` and `run.mjs` (as `postgres`), `analytics-service/routers/cron.py` (comments only). Ruling 3 as worded cannot be carried out by a repo migration; returned to the founder.
- ⛔ CORRECTED 2026-12-08 — founder ruling 3 REPLACED (via AskUserQuestion, relayed by the coordinator): "Accept as named residual (Recommended)". The ruling and measurement above are kept as lineage. NO revoke migration. The residual is named `[280-PGNET-QUEUE-PUBLIC-READ]`: the GitHub token is fine-grained, single-repo, Actions-only and expiring; its `net.http_request_queue` row lives for seconds (until the pg_net worker sends it, at most the 10 s timeout); the Vault-held analytics service key already has the same exposure through the existing ticks. The go-live runbook gains a founder pre-flight: confirm in the Supabase dashboard that `net` is NOT among the Data API's exposed schemas (exact click path in the runbook). — **Reversibility:** costly — an accepted security residual on PROD.

### Review fixer round decisions (2026-12-08, phase agent)
- Dispatch-silent fix for the silent-failure MEDIUM: the prober's `prod_prober` contact row records `trigger` in its metadata; a named prober defect fires when no `trigger=pg_cron` contact exists in the last 3 h, armed only once `cron-manifest.json` lists an active `prod_prober_dispatch` job (so it switches on at go-live, not before); the SC-1 measurement counts only `trigger=pg_cron` contacts; the workflow header and runbook sentences claiming the watchdog catches a dead dispatch while `schedule:` delivers are corrected.

### Claude's Discretion
- Plan split, file layout of new tests, gate SQL test shape for the new SECDEF function (pg-lane `net` stand-in, as `test_prod_prober_cadence.sql` does).

</decisions>

<code_context>
## Existing Code Insights

### Reusable Assets
- `public.prod_prober_cadence_check()` (latest body in `supabase/migrations/20261127130000_cron_destinations_exact.sql`) — the Vault read, blank-key guard, exact-origin guard and un-swallowed `net.http_post` idiom the dispatch function copies.
- `docs/runbooks/prod-prober-cadence-go-live.md` — the live-op runbook shape (pre-flight, schedule, manifest re-capture, blast radius).
- `scripts/prod-prober/arms/cron-obs.mjs` — `MATCH_BODY_FAILING`, `MATCH_BODY_HEALTHY` (:396), `bodyStatus`, `bodyFailedCount` (:424), leak sites at :639 (`error_msg`) and :650 (`Body (first 200 chars)`).
- `supabase/tests/test_prod_prober_cadence.sql` and `scripts/pg-lane/fixtures/34-fixture-pg-net-stand-in.sql` — the lane-only `net` stand-in for observing a post.

### Established Patterns
- Defect lines print tokens and integers only (Phase 246 body defects); the issue is public.
- New SQL gates move several censuses (mutation floors, lane-only exclusions, RED-UNDER annotations): grep them all.
- `src/__tests__/prod-prober-wiring.test.ts` binds arm constants to the committed cron manifest.

### Integration Points
- `.github/workflows/prod-prober.yml` (`workflow_dispatch` inputs `mode`, `arm`; header comment at the `schedule:`).
- `scripts/prod-prober/cron-manifest.json` and `cron-drift.mjs` (a new live job must be in the manifest).

</code_context>

<specifics>
## Specific Ideas

- The founder wants the exact founder steps (token scopes and the Vault secret name) handed back when the code is ready; the token value is never seen by an agent.

</specifics>

<deferred>
## Deferred Ideas

- Making the match engine itself return a non-`ok` status when `0 < failed <= processed` (analytics-service change) — not ruled; the prober defect covers the signal.

</deferred>
