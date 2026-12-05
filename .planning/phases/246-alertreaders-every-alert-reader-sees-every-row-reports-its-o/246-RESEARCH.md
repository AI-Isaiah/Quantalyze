# Phase 246: ALERTREADERS - Research

**Researched:** 2026-12-01
**Domain:** alert readers on the existing paging path: a pg_cron SQL reader (`ops_staleness_check`) and its pg_net delivery, the Python ops-alert route and scrub-row reader, and the hourly production prober (cron-obs, freshness)
**Confidence:** MEDIUM-HIGH. Every in-repo claim was read this session. Two pg_net behaviours (that a failed or timed-out request always leaves a response row, and that the migration owner can read `net._http_response` on PROD) rest on documentation plus one assumption, because no PROD read was possible from this agent (see Open Questions 1 and Wave 0).

<user_constraints>
## User Constraints (from CONTEXT.md)

### Locked Decisions

**Founder rulings (2026-12-01, relayed by the main session; recorded verbatim)**
- **Match-engine "processes nothing" (ALRT-08): "Only real failures (Recommended)".** A tick fails on non-2xx, timeout, no response, or a 200 whose status is total_failure, degraded, kill_switch_unavailable or empty_universe. disabled and no_allocators are not failures. ok/partial with processed:0 is healthy. — **Reversibility:** costly — it sets what the prober pages on, and a looser rule would page every hour on PROD today
- **Strategy-mode freshness (`[233-STRATEGY-FRESHNESS-UNWATCHED]`): "Trails its key >2d (Recommended)".** A non-archived strategy with an api key pages freshness-stale (strategy tag) when its newest strategy-mode day trails its key's newest key-mode day by more than FRESHNESS_BOUND_DAYS (2). It goes in the same prober freshness arm, and nothing pages twice. — **Reversibility:** costly — it is the founder-ruled rule that closes the TODOS entry

**Decided autonomously (defaults the planner may refine with evidence; this research says why where it does)**
- [Delivery] Q: "How does ops_staleness_check learn its own delivery outcome?" → Selected: "Each tick stores the pg_net request ids it posted in its own observer row's metadata. The next tick reads net._http_response for those ids: a non-2xx, a timeout, an error_msg, or no response row once the request is older than the in-flight grace counts as a failed delivery. The failure is written to that tick's observer row (status error, a named delivery cause), so it is readable outside the function. Research decides whether the tick also RAISEs (a RAISE would roll back its own observer row; the TODOS fix text says RAISE). Whichever is chosen must leave a signal that a reader outside the cron sees." — one function body and its gate, re-applied by the next forward migration
- [Delivery] Q: "Who reads a failed-delivery or absent observer row?" → Selected: "The prod-prober (a path outside pg_net and the analytics route). An arm reads ops_staleness_check's observer rows: a recent row naming a failed delivery is a defect, and no observer row inside its cadence is a defect. This is 'add ops_staleness_check to the prober's cadence list' from the TODOS fix text." — a prober arm and its fixtures
- [Delivery] Q: "Is the header comment's 'that absence is itself the next tick's evidence' kept?" → Selected: "Corrected to describe the code that now reads it." — a comment
- [Scrub reader] Q: "How does the scrub reader read every row?" → Selected: "Select every mt5_terminal_scrub row newer than the last seen (completed_at, id), with a bounded batch (the TODOS fix text says 'or limit 10'), oldest first, and page each non-scrubbed row. First tick of a process: research decides the cold-start lower bound (for example the open-page record or a fixed lookback), so a redeploy neither re-pages history nor misses a row." — process-local reader state and one select
- [Scrub reader] Q: "How is a second same-cause failure within an hour kept from being dropped (N3)?" → Selected: "The scrub source's outage window is keyed on row identity, or the scrub reader uses a page variant that skips the window (both are the TODOS fix text options; research picks one). Test: outage A, outage B with no recovery, B captures." — window keying inside ops_alert.py
- [Scrub reader] Q: "How does the reader stop hiding its own read errors at WARNING (F6)?" → Selected: "Count consecutive read failures and page mt5_terminal_scrub / reader_failed at a small threshold. The scrub-reader handlers that Phase 245's ALRT-04 AST pin allowlisted with a pointer to 246 (_scrub_restart_recovery, the outer handler of read_unscrubbed_validation_terminal, the monitor's reader-bound arm) move to ERROR or a page, and they leave that allowlist." — log levels and a counter
- [Paging level] Q: "What pages for cron_sync, and how often?" → Selected: "Cohort level: a RUN failure (a heartbeat error starting 'cron_sync aborted', no_strategy_backed_keys, no_key_synced, or every key non-ok) on two consecutive heartbeats pages once per episode, not every hour. Account level: one key non-ok on two consecutive heartbeats pages once for that key's episode, under a non-identifying key tag. Each episode ends with one recovered notice when the condition clears. The once-per-episode bound lives in ops_staleness_check (it reads its own previous observer row), so the hourly ops_alert window is no longer what bounds it." — a function body, a heartbeat metadata field and the alert route's optional event field
- [Paging level] Q: "How does the recovered notice reach the founder?" → Selected: "ProberCadenceAlert gains an optional, backward-compatible event field (outage by default, or recovered). ops_staleness_check posts recovered once when the cause it last paged clears. The route maps it onto ops_alert.page(event='recovered')." — an optional field on an internal route; the SQL caller is the only producer
- [Paging level] Q: "Where does per-key state come from without writing an id?" → Selected: "The cron_sync heartbeat row's metadata gains the non-ok keys as tags: the first 8 hex characters of an md5 of the key id, the same tag shape the freshness arm prints. Never a raw id, label or account number. Research confirms that no reader exposes metadata publicly." — a metadata field
- [Match-engine cron] Q: "Where does the run-outcome check live?" → Selected: "In the prober's cron-obs arm, which already joins match_engine_cron runs to net._http_response and pages non-2xx, timeouts and missing responses. It now also parses the response body's status field (content_head is already selected, capped at 200 characters) and judges it under the founder rule above. A body it cannot parse is a defect, not a pass. The job and the arm are already in scripts/prod-prober/cron-manifest.json and the prober cadence, so the absence of runs already pages (cron-obs: zero runs in the window is a defect)." — one arm and its fixtures
- [Strategy freshness] Q: "Where does the strategy-mode check live?" → Selected: "In the prober's freshness arm, next to the key-mode rule, same public-output rules: tags only, days and counts only." — one arm and its fixtures
- [Manifest] Q: "Does scripts/prod-prober/cron-manifest.json change?" → Selected: "Only if a new pg_cron job or a changed job command is introduced. ops_staleness_check's command and schedule do not change, so its manifest row stays byte-equal. If research finds a new job is needed, the manifest is re-captured from PROD with --capture-manifest after the apply, never hand-edited." — a captured file
- [Proof] Q: "How are the gates proven?" → Selected: "SQL gates in supabase/tests with RED-UNDER twins re-pointed at the new migration (it becomes the live definition, so the twins in test_ops_staleness_check.sql that name 20261127130000 move to it). pytest for the scrub reader, the window and the route. The prober self-test scenario for each new arm. Each one is neutered, goes RED with its named arm first, is restored by cp from a byte backup with cmp, and goes GREEN, recorded verbatim in the plan SUMMARY. mypy strict and the analytics pre-push check run in every analytics plan. Censuses (mutation floors, sql-gate-lint self-test, data-dependence lint) move together." — tests only

### Claude's Discretion
- Plan split by topic: the S5 SQL migration (delivery + paging level, one function copy), the Python scrub reader + window, the route's recovered event + heartbeat tags, the prober arms (cron-obs body status, freshness strategy mode, ops_staleness_check observer and cadence). Write scopes are listed by symbol where files are shared.
- The migration ships alone in the serial migration lane, and a baseline re-dump follows its PROD apply (pre-authorized).

### Deferred Ideas (OUT OF SCOPE)
- Outside scope, reported to main, and main handles it separately (2026-12-01): the prober contacted PROD only twice in the 24 h before 2026-12-01 10:20Z, and `prod_prober_cadence_check` paged 6 times in that window. This phase leaves it alone.
- `PROBER-ALERT-DELIVERY-UNVERIFIED-01` (prod_prober_cadence_check's own delivery) is cited as F5's sibling, but TODOS.md has no entry under that id (measured 2026-12-01: its only hit is inside the F5 entry). It is not in this phase's requirements. The F5 entry's pointer to it goes away when F5 is deleted.
</user_constraints>

<phase_requirements>
## Phase Requirements

| ID | Description | Research Support |
|----|-------------|------------------|
| ALRT-05 | `ops_staleness_check` reads its own delivery outcome from `net._http_response` and reports a failed delivery; a queued pg_net request is never taken as delivered | Section "ALRT-05 design": previous-row id read, NULL-safe failure predicate, grace and TTL legs, no RAISE (and why), lane stand-in for `net._http_response`, prober reader (cron-obs step) |
| ALRT-06 | The scrub reader reads every row since its last tick; a second same-cause failure within an hour is paged | Section "ALRT-06 design": (completed_at, id) cursor, cold-start rule, N3 fix by row-identity cause suffix (a window bypass alone fails), reader_failed counter, ALRT-04 pin entries that leave |
| ALRT-07 | One key failing two syncs in a row does not page every hour; account/cohort paging then one recovered notice | Section "ALRT-07 design": writer-side `run_failed` flag and `non_ok_key_tags`, SQL episode state carried in observer rows, confirmed-delivery rule, route `event`/`subjects`, ops_alert window interplay |
| ALRT-08 | A failed match-engine cron run produces a readable signal outside the cron, and its absence pages | Section "ALRT-08 design": body-status judge in cron-obs under the founder rule, unknown-status rule, fixture rewrite; the absence leg is already true (evidence below) |
| (TODOS) `[233-STRATEGY-FRESHNESS-UNWATCHED]` | Strategy-mode freshness, founder rule "trails its key >2d" | Section "Strategy freshness design": third read statement, judge, suppression rule, public-output rules |
</phase_requirements>

## Project Constraints (from CLAUDE.md)

Extracted from `the repo root CLAUDE.md`, `AGENTS.md` and the global `~/.claude/CLAUDE.md`. These carry the authority of locked decisions.

- **Database safety.** The checkout's Supabase CLI is linked to PRODUCTION. Never `supabase db push`, `db reset --linked`, `--project-ref` or `--db-url` from the checkout. Migrations reach TEST then PROD only by merge (`supabase-migrate.yml`: `apply-test`, then PROD auto-apply, no human gate since 2026-09-23). Run the marker query (`SELECT shobj_description(oid, 'pg_database') ...`) before any statement that writes; `current_database()` proves nothing.
- **Forward migrations only.** Re-base on the latest definition, byte for byte apart from the delta. Cite mutation floors by symbol (`FILES_FLOOR`, `ARMS_FLOOR`, `WAIVED_CEILING` in `scripts/mutation-floors.mjs`), never restate a number. `WAIVED_CEILING` stays 0: no waivers.
- **TODOS.md holds open work only.** A ship deletes the entries it closes in the same PR and names them in the CHANGELOG entry. Fix every pointer to a closed id (code comments, tests, runbooks) in the same PR. LOW/Info review survivors are never booked in TODOS.md.
- **CHANGELOG discipline.** Every ship writes a unified CHANGELOG entry (enumerate commits, group by theme, cross-check) in the same commit as the VERSION bump; `VERSION` and `package.json` are byte-equal 4-digit strings; never run `npm version`. Never write the skip-CI trailer tokens in a commit or PR body.
- **Public repo.** No secrets, PROD ids, emails, home paths or account numbers in tracked text. The prober defect table is copied verbatim into a public GitHub issue: tags, days and counts only.
- **Never quote a credential-shaped literal in CHANGELOG prose** (gitleaks scan of the squash commit).
- **Gate integrity.** Every gate must be able to fail: neuter, see RED with the named arm first, restore from a byte backup (`cp` back, `cmp`), see GREEN. Never `git checkout/restore/stash` uncommitted work. `grep -a` always. A new `supabase/tests` arm moves several censuses: grep them all.
- **GSD rules.** Run workflow dispatch steps; never hand-dispatch `gsd-*` agents. `gsd-tools` handlers on ROADMAP/STATE: `git diff` after every run. Verification uses `verified_at_sha` + `drift_subjects`, never `covered_digest`/`covered_files`; never list `TODOS.md`, `CHANGELOG.md`, `VERSION`, `package.json` in `drift_subjects`.
- **Ship rules (memory).** A ship branch changes nothing under `.planning`. Mypy strict belongs in every analytics-touching plan. No AI authorship trailers. Docker cleanup after any Docker use. Banned packages list applies (no package is added by this phase).
- **AGENTS.md:** "This is NOT the Next.js you know" - this phase touches no Next.js code (no change to `src/lib/ops-alert-contract.ts` is required, see below), so the Next.js docs clause is not engaged.

## Summary

Five readers are blind in five different ways, and the evidence is in the code. `ops_staleness_check` discards every pg_net request id (`v_req` is overwritten on each `net.http_post`, `20261127130000_cron_destinations_exact.sql:530,678-692,697-711`) and never reads `net._http_response`. The scrub reader selects `limit(1)` (`mt5_validation_liveness.py:377-391`) and logs its own failures at WARNING (`:550-561`). The hourly staleness arm pages `two_consecutive_errors` from any two `error` heartbeats (`:563-564`), and `cron_sync` writes an `error` row whenever any one key is non-ok (`routers/cron.py:2071-2109`). The prober's cron-obs arm reads the match-engine response's status code but never its body (`cron-obs.mjs:179,459-481`). The freshness arm judges key-mode series only (`freshness.mjs:57-59`).

Four findings change the shape of the plan relative to the TODOS fix text, and each is measured below: (1) **no RAISE** in `ops_staleness_check`, because a RAISE after `net.http_post` discards that tick's own alerts (pg_net requests start only at commit) as well as the observer row, and a reader that dies on its own delivery check would stop every staleness page; the failure goes into the observer row and the tick keeps posting. (2) **N3 cannot be fixed by skipping the window**: the Sentry rule throttles per issue fingerprint `(source, cause, event)` for one hour and Phase 245 refuses to credit a capture inside that interval, so a second row with the same cause reaches nobody; row identity has to be part of the cause (and so of the fingerprint). (3) **Once-per-episode plus async delivery is fail-silent unless delivery feeds back**: an outage post that never lands would mark the episode paged forever, so an episode is carried forward as paged only when the previous tick's request for it was observed delivered or is still in flight. (4) **Six TODOS entries close, not five**: the ALRT-08 source is the un-id'd bullet "Match-engine cron health check missing" at `TODOS.md:1831-1833`, which `REQUIREMENTS.md` cites by a stale line number ("covers: L2255").

**Primary recommendation:** one SQL migration (alone in the serial lane, filename NOT ending `_ops_staleness_check.sql`) that re-bases `ops_staleness_check` on the 242 body with a delivery check, episode state in the observer row and recovered posts; ship the Python route and heartbeat plan (`event`, `subjects`, `run_failed`, `non_ok_key_tags`) BEFORE the migration so an old route never pages a recovered notice as an outage; extend cron-obs (body status, ops-staleness observer step) and freshness (strategy mode) in the prober; key scrub pages on row identity inside the cause; and prove every gate RED-then-GREEN from byte backups.

## Architectural Responsibility Map

| Capability | Primary Tier | Secondary Tier | Rationale |
|------------|-------------|----------------|-----------|
| Read the previous tick's pg_net outcome | Database (SECURITY DEFINER pg_cron function) | - | `net._http_response` is database-local; only the function that posted knows the ids |
| Report a failed delivery outside the cron | CI prober (GitHub Actions, psql via pooler) | Database (observer row is the signal) | The delivery path (pg_net then the analytics route then Sentry/email) cannot report its own failure; the prober is a separate path and files a public issue |
| Once-per-episode bound, recovered notice | Database (state in own observer rows) | Analytics service (`ops_alert.page` event mapping) | The CONTEXT decision; also keeps state durable across analytics redeploys |
| Per-key and run-failure classification of a sync | Analytics service (heartbeat writer) | Database (reads two newest heartbeats) | The writer holds per-key statuses and the `problems` list; SQL cannot see them |
| Scrub-row reading, cursor, reader_failed counter | Analytics service (session monitor tick) | Database (`cron_runs` rows) | The reader runs in the monitor loop; rows are written by the scrub |
| Match-engine run outcome | CI prober (cron-obs) | Database (`net._http_response`, `cron.job_run_details` for timing only) | Outside-the-cron signal; body status lives only in the pg_net response |
| Strategy-mode freshness | CI prober (freshness arm) | Database (`csv_daily_returns`, `strategies`) | Same arm and public-output rules as key mode |
| Page channel (Sentry, founder email) | Analytics service `ops_alert` | Next.js `/api/cron/ops-alert` (email) | Existing; unchanged contract |

## Standard Stack

### Core (all already in the repo; nothing is installed)

| Component | Version | Purpose | Why standard |
|-----------|---------|---------|--------------|
| PostgreSQL + pg_cron + pg_net (managed Supabase) | pg_net behaviour per docs; version unmeasured (see A3) | The reader and the response table | The only mechanism that exists; `net._http_response` columns `id, status_code, content_type, headers, content, timed_out, error_msg, created` [CITED: https://supabase.com/docs/guides/database/extensions/pg_net] |
| pg-lane (`scripts/pg-lane/run.sh`, PostgreSQL 16 + pg_cron preloaded) | local: `/opt/homebrew/opt/postgresql@16/bin` [VERIFIED: `run.sh --print-pgbin` this session] | The gate lane for LANE-ONLY pg_net gates | `test_ops_staleness_check.sql` is LANE-ONLY on fixture 34 (header `-- LANE-ONLY:`), run by `sql-mutation` |
| Mutation runner `scripts/mutation-runner/run.mjs` | Node 25.8.1 locally | RED-UNDER twin execution | `--file supabase/tests/test_ops_staleness_check.sql` ran clean this session: `arms: 16/16/0`, `biting: 16`, exit 2 (diagnostic, never 0), 45 s |
| prod-prober `scripts/prod-prober/run.mjs` | self-test `109/109` [VERIFIED: ran this session] | Outside-the-cron signal | Existing arms `cron-obs`, `freshness`; `ARMS_FLOOR` stays 5 (no new arm) |
| FastAPI + pydantic (analytics-service) | existing | `ProberCadenceAlert` body validation | Default `BaseModel` ignores unknown fields: an OLD route receiving `event` pages it as an outage (ordering hazard, Pitfall 6) |
| pytest, mypy strict | local pytest 9.0.2, mypy 2.0.0, Python 3.14.3; CI Python 3.12 (`pyproject.toml` `python_version = "3.12"`) | Python gates | CI mypy command below; the local interpreter differs from CI, so re-run with the venv CI builds when in doubt |

### Alternatives Considered

| Instead of | Could use | Tradeoff |
|------------|-----------|----------|
| Observer-row episode state | A new state table | Needs a migration with RLS and grants; the observer row already carries per-tick metadata, `cron_runs` is admin-read-only (`cron_runs_admin_read` policy, baseline.sql) and `test_cron_runs_rls.sql` pins it. Rejected (Rule 2) |
| New prober arm for ops_staleness | New step inside `cron-obs` (like `judgeLedgerFanout`) | A new arm moves `ARMS_FLOOR` (5), the workflow name "(five arms, hourly)", `requiredEnv` accounting and wiring pins for no gain. Recommended: a step inside cron-obs that runs unconditionally |
| RAISE on failed delivery | Observer-row error status, no RAISE | See "ALRT-05 design", reasons 1-4 |

**Installation:** none. **Package Legitimacy Audit:** this phase installs no external package, so the gate has nothing to check and no row to emit. (No `npm`/`pip` command is part of any plan; if a plan finds a need for one, it stops and runs the legitimacy seam first.)

## Architecture Patterns

### System Architecture Diagram

```
 hourly :40  pg_cron job 44 -> public.ops_staleness_check()  (SECURITY DEFINER, owner-alone EXECUTE)
   |
   |-- (1) read PREVIOUS observer row of cron_name='ops_staleness_check'   [before this tick's INSERT]
   |        metadata.posts = [{id,kind}]   metadata.episode state (cohort flag, key tags)
   |-- (2) delivery check: for each previous post id -> net._http_response
   |        delivered | failed(non_2xx, transport, no_response) | pending(<grace) | unknown(>=ttl)
   |        read failure (42501/42P01/3F000) -> delivery_cause='check_unreadable', tick CONTINUES
   |-- (3) arms: cron_sync heartbeat (never_ran, heartbeat_stale, run_failed x2, key tags x2)
   |           backfill queue (unchanged)        + episode transitions vs previous state
   |-- (4) INSERT observer row (status error iff any cause OR delivery_cause)  RETURNING id
   |-- (5) Vault key + url guards (RAISE before any post, unchanged)
   |-- (6) net.http_post -> /api/prober-cadence-alert  (outage | recovered, subjects)
   |-- (7) UPDATE own observer row: metadata.posts = ids returned by (6)      [same transaction]
   v
 pg_net worker (async, after COMMIT) --HTTP--> analytics-service /api/prober-cadence-alert
   |                                              -> ops_alert.page(source, cause, event, extra_tags)
   |                                              -> Sentry capture (rule throttle 60 min per fingerprint) + founder email
   v
 net._http_response row (id = request id; kept pg_net.ttl, default 6 h)  <-- read by (2) one tick later

 hourly GitHub Actions: prod-prober (best-effort delivery) -> psql via pooler, SELECT only
   |- cron-obs: match_engine_cron runs x net._http_response (time join) -> status code AND body status (NEW)
   |- cron-obs: ops_staleness_check observer rows -> absent / delivery failed (NEW step, runs unconditionally)
   |- freshness: key mode (existing) + strategy mode (NEW read) -> freshness-stale, suppression by key
   v  any defect -> public GitHub issue (incident.mjs, kind-independent) -> founder email

 analytics-service session monitor tick (~10 min): read_unscrubbed_validation_terminal
   cursor (completed_at,id) -> rows oldest-first, limit 10 -> page(cause = kind:rowtag) ; read failure -> counter -> reader_failed
```

### Recommended Project Structure (write scopes by symbol)

```
supabase/migrations/<stamp>_ops_staleness_delivery_and_episodes.sql   NEW (ONE copy of the function)
supabase/migrations/down/<stamp>-rollback.sql                          NEW (manual rollback, convention below)
supabase/schema/functions/ops_staleness_check.sql                      REGENERATE (npm run schema:functions)
supabase/tests/test_ops_staleness_check.sql                            EDIT: RED-UNDER-SETUP, twins, new arms, sentinel
scripts/pg-lane/fixtures/34-fixture-pg-net-stand-in.sql                EDIT additive: net._http_response + header text
analytics-service/routers/cron.py   ProberCadenceAlert, _escalate_prober_cadence_gap,
                                    _CRON_SYNC_HEARTBEAT_METADATA_KEYS, _cron_sync_heartbeat_row
analytics-service/services/mt5_validation_liveness.py   _ScrubReaderState, _read_newest_scrub_row (replace),
                                    _advance_scrub_state, _scrub_restart_recovery, read_unscrubbed_validation_terminal,
                                    READ_TICK_BOUND_S
analytics-service/services/mt5_session_monitor.py       run_mt5_session_monitor_tick reader-bound arm only
analytics-service/services/ops_alert.py                 NO code change recommended (docstring only if needed)
scripts/prod-prober/arms/cron-obs.mjs      judgeCronObs, new SQL const + parser + judge step, REMEDIES
scripts/prod-prober/arms/freshness.mjs     new SQL const + parse + judge, run(), REMEDIES text
scripts/prod-prober/run.mjs                DEFECT_KINDS, KIND_ASSERTIONS, ARM_FIXTURE_TABLE, fixtureSql, SELF_TEST_SCENARIOS
scripts/prod-prober/fixtures/cron-obs/*, fixtures/freshness/*
src/__tests__/prod-prober-wiring.test.ts   EXPECTED_DEFECT_KINDS, SELF_TEST_SCENARIOS pins
```

### Pattern 1: Delivery check that cannot kill the alarm (ALRT-05)

**What:** read the previous observer row's `posts`, join `net._http_response` by id, classify, record in this tick's observer row, never RAISE, never skip the post.
**Why no RAISE** (four independent reasons, each sufficient):
1. pg_net starts a request only when the calling transaction commits [CITED: https://supabase.github.io/pg_net/api/ "HTTP requests are not started until the transaction is committed"]. A RAISE after `net.http_post` therefore discards this tick's own alerts (the queue row is part of the rolled-back transaction) and the ids with them.
2. It rolls back the observer INSERT (existing precedent: S10 "leaves no observer row (the RAISE rolled the INSERT back)", `test_ops_staleness_check.sql` header lines 50-53), so the failure would be recorded nowhere readable. `cron.job_run_details.status` is not evidence by repo rule (`cron-obs.mjs:11-21`).
3. A function that dies on its own delivery check stops all staleness pages, turning one lost delivery into a dead alarm. Failure must be loud in the row and in the prober, and the tick must still try to deliver.
4. The existing RAISEs (`:646-670`) all sit before any post by design; the delivery check is read-only bookkeeping and belongs in the row.

**Failure predicate (NULL-safe, important):** timeouts leave a row with `status_code` NULL and `error_msg` set, and `timed_out` has been observed NULL in that case [CITED: https://supabase.com/docs/guides/troubleshooting/webhook-debugging-guide-M8sk47 ; https://github.com/supabase/pg_net/issues/180 "timed_out in net._http_response is always NULL" on pg_net 0.14.0]. So a response is delivered only when `status_code BETWEEN 200 AND 299 AND timed_out IS NOT TRUE AND error_msg IS NULL`; everything else that has a row is failed. A bare `status_code >= 300` or `timed_out = true` reads NULL as healthy: the silent-healthy shape this repo's house comments warn about.

**Classification of each previous post id** (constants declared once in the function DECLARE, cited by symbol elsewhere):

| State | Condition | Counts as |
|-------|-----------|-----------|
| delivered | row found, predicate above true | `delivery_checked` |
| failed `non_2xx` | row found, `status_code` not NULL and outside 200-299 | `delivery_failed` + cause |
| failed `transport_error` | row found, `status_code` NULL or `error_msg` not NULL or `timed_out` true | `delivery_failed` + cause |
| failed `no_response` | no row, previous observer row older than `c_inflight_grace` and younger than the pg_net TTL | `delivery_failed` + cause |
| pending | no row, previous observer row younger than `c_inflight_grace` | not judged |
| unknown | no row, previous row older than the TTL (row may have been pruned) | `delivery_unknown`, NOT a failure |

`c_inflight_grace` = `'120 seconds'`, the same boundary as `IN_FLIGHT_GRACE_SECONDS` in `cron-obs.mjs:134` (the request's own `timeout_milliseconds := 60000` plus dispatch headroom). The tick is hourly, so in production the previous row is about 3600 s old and the grace only matters for manual calls and the lane. TTL: read `current_setting('pg_net.ttl', true)` inside a narrow handler that falls back to a declared `c_pgnet_ttl_default` of `'6 hours'` on NULL or a failed interval cast (an uncaught cast error would be the same dead-alarm failure as a RAISE). The default is documented as 6 hours [CITED: pg_net docs "stored for 6 hours"]; PROD's actual setting is unmeasured (A3).

**Reading failure is a named cause, not a crash:** wrap ONLY the `net._http_response` read in a handler for `insufficient_privilege` (42501), `undefined_table` (42P01) and `invalid_schema_name` (3F000) that sets `delivery_cause := 'check_unreadable'` and continues. This is the one place a narrow handler is right: the thing being protected is the alarm's ability to post, and the cause is written to the observer row and read by the prober. It does not swallow a post failure.

**Selecting columns:** `id, status_code, timed_out, error_msg, created` only. Never `headers` or `content`: the request-header side of pg_net can carry the service key [CITED: https://supabase.com/kb/troubleshooting/database-roles-can-read-request-headers-queued-by-pg_net], and the prober self-test already bans the `headers` token in any `*_SQL` constant (`run.mjs:2232-2259`).

**Where the ids live, and the ordering wrinkle:** the observer row is INSERTed before any post (existing invariant, kept) and the ids exist only after the posts, so the function does `INSERT ... RETURNING id INTO v_obs_id`, performs the posts collecting `{id, kind}` pairs, then `UPDATE public.cron_runs SET metadata = metadata || jsonb_build_object('posts', ...) WHERE id = v_obs_id` (same transaction, owner is RLS-exempt as the existing INSERT already relies on). `kind` names which episode each post belongs to (needed by Pattern 3).

**Previous row selection:** the immediately previous observer row, `ORDER BY completed_at DESC, id LIMIT 1` over `cron_name = 'ops_staleness_check'`, read BEFORE this tick's INSERT. A row with no `posts` means nothing to check. Do not scan "rows with posts": an old row with posts would be re-judged forever (and read as `unknown` after the TTL) on every later healthy tick.

**Gate arms must delete earlier observer rows first:** the gate runs inside ONE transaction (`BEGIN; DO $$ ... ROLLBACK;`), so `now()` is constant across arms and every arm's observer row has the same `completed_at`; "previous row" would resolve to an earlier arm's row. Each delivery arm starts with `DELETE FROM public.cron_runs WHERE cron_name = 'ops_staleness_check'` and plants the previous row at an explicit offset (`now() - interval '1 hour'`), the way every existing arm plants heartbeats at explicit offsets.

### Pattern 2: A lane stand-in for `net._http_response`

Fixture 34 says in its own header that `net._http_response` "is deliberately NOT modelled here" (`34-fixture-pg-net-stand-in.sql:32-34`) and its stand-in `net.http_post` returns the recording row's id. ALRT-05's test needs the table: add, additively and with the real columns, `CREATE TABLE IF NOT EXISTS net._http_response (id BIGINT, status_code INTEGER, content_type TEXT, headers JSONB, content TEXT, timed_out BOOLEAN, error_msg TEXT, created TIMESTAMPTZ NOT NULL DEFAULT now())`, correct the header sentence, and keep "NEVER APPLIED TO TEST OR PROD". The three gates that apply fixture 34 (`test_ops_staleness_check.sql`, `test_cron_sync_tick.sql`, `test_prod_prober_cadence.sql`) are unaffected by an extra table. A 401 is driven by inserting a row whose `id` equals a recorded `net._lane_posts.id` with `status_code = 401`. The LANE-ONLY register (`ci-anti-skip-gate.contract.test.ts:762-771`) names `net._lane_posts` for this file and needs no change because the file stays LANE-ONLY on the same fixture.

The stand-in is "the fixture author's MODEL of pg_net, not pg_net" (fixture header). Two things it cannot prove, and the plan must cover them elsewhere: that the real columns and privileges exist (catalogue assertion in the migration's verify block, below) and that PROD answers as modelled (Wave 0 read plus the post-apply read).

### Pattern 3: Episode state carried in observer rows, with delivery feedback (ALRT-07)

State lives in the tick's own observer row metadata (admin-read-only table; closed keys; ids, names, tags and integers only):

- `posts`: `[{id, kind}]` for this tick's requests (`kind` in `sync_stale`, `backfill`, `cohort_outage`, `cohort_recovered`, `key_outage`, `key_recovered`).
- `episode`: `{cohort: bool, keys: [tag, ...]}`, the set this tick considers PAGED.
- `delivery_checked`, `delivery_failed`, `delivery_unknown` (ints) and `delivery_cause` (name or null).

Transition per tick (previous state `P` read from the previous row, current condition `C` from the two newest closed heartbeats):

| Condition | Action |
|-----------|--------|
| in `C`, not in `P` | page outage once; add to `episode` |
| in `C`, in `P`, and the previous tick's post for it was delivered or pending | no post (the hourly bound); carry in `episode` |
| in `C`, in `P`, but the previous tick's post for it FAILED delivery | re-post; carry in `episode` (this is what makes once-per-episode safe against a lost request) |
| in `P`, not in `C`, newest heartbeat is a readable (non-aborted) row | post recovered once; drop from `episode` |
| in `P`, newest heartbeat is an aborted row (no tags, `metadata` empty) | keep in `episode`, post nothing: unknown is not cleared |

Condition definitions: cohort `run_failed` is true when the NEWEST TWO closed `cron_sync` rows both carry `metadata.run_failed = 1`; key tag `t` is open when `t` is in `metadata.non_ok_key_tags` of both. `never_ran` and `heartbeat_stale` stay as 242 left them (still re-paged by the process window, because a dead sync deserves a reminder; flagged in Open Question 4). A recovered notice for these is not required by ALRT-07 and is not added.

A recovered post that fails delivery is not retried (documented limit): losing it leaves one outage page without a recovered notice, and the failure is still recorded and prober-visible.

### Pattern 4: Heartbeat fields written by the writer, not re-derived in SQL (ALRT-07)

`_cron_sync_heartbeat_row` already computes the `problems` list and the abort case. Add two metadata fields from that same function so there is one definition (the file's own "ONE DEFINITION" rule, `cron.py:2018-2040`): `run_failed` (1 when `aborted is not None`, or `no_strategy_backed_keys` / `no_key_synced` is in `problems`, or every processed key was non-ok; else 0) and `non_ok_key_tags` (sorted list of at most 20 eight-hex md5 tags of `key_id` for results whose `status` is in `_NON_OK_STATUSES` or whose `fetch_degraded` is truthy). Tags from `hashlib.md5(str(key_id).encode(), usedforsecurity=False).hexdigest()[:8]`, identical to the freshness arm's `left(md5(api_key_id::text), 8)` (`freshness.mjs:134`). The response's `results` list is capped at `RESULTS_CAP = 50` with non-ok keys first (`cron.py:120,2839-2848`), so tags are complete unless more than 50 keys are non-ok, which is a cohort-level event anyway. `_CRON_SYNC_HEARTBEAT_METADATA_KEYS` is a closed counters-only set pinned by `tests/test_cron_router.py::TestCronSyncHeartbeat` (`:8257-8258`); the pin is edited deliberately, and `_is_counter` filtering does not admit a list so the tags need their own branch.

"Every processed key non-ok" must be expressed with the response arithmetic: `total_keys` includes `skipped_no_strategy` keys (`cron.py:2286,2851`), so the predicate is `synced == 0 and deferred == 0 and (total_keys - skipped_no_strategy) > 0` on an `error` row; a test must drive it.

### Pattern 5: Route and `ops_alert` interplay (ALRT-07)

`ProberCadenceAlert` gains `event: Literal["outage", "recovered"] = "outage"` and `subjects: list[str] | None = None` (each `^[0-9a-f]{8}$`, at most 20). A `Literal` makes a typo a 422, which the new delivery check then reports, instead of silently paging a recovery as an outage (`ops_alert._normalise_event` treats an unknown event as an outage by design). `_escalate_prober_cadence_gap` currently hardcodes `event="outage"` and its `logger.error` text says "exceeded the measured cadence ceiling" (`cron.py:2992-3016`); branch both. `since` is computed from `gap_minutes` (`:3001-3005`): for a recovered post the SQL sends the minutes since the episode's first page so the notice carries an honest `since`.

Facts about the window that shape the design [VERIFIED: `ops_alert.py:351-388`]:
- `_admit_through_window` on a `recovered` event drops every outage entry of the source and admits ONE recovery per source per window "whatever cause it names". So two recovered notices for source `cron_sync` in one hour collapse to one, and any recovery clears the source's open outage entries.
- Outage entries are keyed `(source, cause, event)` with `OPS_ALERT_WINDOW_S = 3600.0`; the hourly tick lands at about the same interval, so jitter can put a legitimate second page at `3599.x` seconds and drop it. Once-per-episode posting in SQL removes that dependence for the new episodes.
- `scrub_alert_detail` replaces every run of five or more digits with `<digits>` (`:194,217`), so an eight-hex tag inside `detail` can be corrupted (for example `ab123456` becomes `ab<digits>`). Tags must travel as Sentry tags via `extra_tags` (not scrubbed, capped at 200 chars, `:562-563`), not in `detail`. The founder email payload carries only `detail`, so the email names the count and the Sentry event carries the tags; Sentry is the only live paging channel (D-15, `ops_alert.py:612-616`).

Because of the one-recovery-per-source rule and Sentry's per-fingerprint throttle (60 minutes, ONE throttle across outage and recovered, `ops_alert.py:113-128`), the SQL emits GROUPED posts: at most one outage post and one recovered post per tick per level (cohort, keys), the key post naming all new (or all cleared) tags in `subjects`. Per-key causes would put two simultaneously failing keys on one fingerprint within an hour, and the second capture would be not credited (`inside_rule_interval`) and reach nobody. Causes: cohort `run_failed`; keys `key_sync_failed`. A tick in which both levels recover posts the cohort recovered only (one per source per window); the key level's recovery is then reported by the next tick's state, so the SQL must not drop a key from `episode` until its own recovered post has been issued (state follows posts, not conditions alone). The old cause `two_consecutive_errors` is retired; no Sentry rule keys on cause (rule filters on `ops_alert_event`, per `ops_alert.py:113-120`) and the only in-repo readers of the string are the old migrations, the snapshot/baseline text and `test_ops_staleness_check.sql` S4 (`grep -rn two_consecutive_errors`, this session).

`src/lib/ops-alert-contract.ts` needs NO change: `cron_sync` is already in `OPS_ALERT_SOURCES`, both events are in `OPS_ALERT_EVENTS`, and the cause charset is `[a-z0-9_:.-]{1,64}` (read this session). The parity test only compares those three sets.

### Pattern 6: Scrub reader cursor, cold start, and row-identity cause (ALRT-06)

- **Cursor:** `_ScrubReaderState` gains `cursor_completed_at`, `ids_at_cursor` (set), `read_failures` (int), `reader_paged` (bool). Warm tick: `cron_runs` rows for `MT5_TERMINAL_SCRUB_CRON_NAME` with `completed_at >= cursor` ordered `completed_at ASC, id ASC`, `limit(10)`, then drop ids already seen at exactly the cursor timestamp (PostgREST has no tuple comparison; `gte` plus an in-process id set handles ties). One batch per tick; the cursor advances to the last row examined, so a backlog drains at 10 per tick and nothing is skipped. The select keeps the three columns `id,completed_at,metadata` (pinned by `test_the_reader_selects_only_the_three_columns_it_needs_for_the_scrub_cron`, `tests/test_mt5_validation_liveness.py:680`; update that test for the new filter and order).
- **Cold start (no cursor):** lower bound `now - _COLD_LOOKBACK_S`, with `_COLD_LOOKBACK_S = 7200` (twice `_MT5_SESSION_POLL_INTERVAL_CEILING_S`, `mt5_session_monitor.py:177`, which cannot be imported without a cycle: the monitor imports this module, so the literal carries a comment naming the source). Rationale: scrub rows are written by this same service, so a row can only be missed if written in the last tick interval before shutdown or during the redeploy; two ceilings of the poll interval covers both. Within the lookback keep ONLY the unrecovered tail: rows strictly after the newest `scrubbed` row. Rows at or before a `scrubbed` row ended in a recovery the previous process (or `_scrub_restart_recovery` through the durable record) already handled. This strictly improves on today's behaviour, where the newest non-scrubbed row re-pages after a deploy whatever its age. The durable open-page record (`ops_alert_open`) stays the recovery-after-restart mechanism; it is one row per SOURCE (`record_open_page` is idempotent per source and keeps the first cause), so `reader_failed` is NOT written to it (Open Question 3).
- **N3 (second same-cause failure inside an hour):** the TODOS fix text offers "window keyed on row identity" or "a page variant that skips the window". Research finding: skipping the window is NOT enough. Phase 245 refuses to credit a Sentry capture inside the rule's action interval for the same fingerprint `(source, cause, event)` (`ops_alert.py:543-583`, `SENTRY_RULE_ACTION_INTERVAL_S`), and the email is not a live channel (D-15). Row B at T+20 min with the same cause would pass a window bypass and then be an uncredited capture that notifies nobody. Row identity must be part of the cause: `cause = f"{kind}:{tag}"` where `tag` is the first 8 hex of an md5 of the row id, which makes B a different window key, a different credit key and a different Sentry issue in one move, with no change to `ops_alert.py`. `kind` is from `_SCRUB_KINDS` (closed set); a unrecognised kind keeps `unrecognised`. Length: the longest kind plus `:` plus 8 is far inside 64; the recovered cause `recovered_from_` + cause is clamped with `[:64]` exactly as `_scrub_restart_recovery` already does (`:473`). The `since`, `detail` and one-recovered-per-incident behaviour are unchanged: recovery is still per source (one notice per incident, `ops_alert.py:372-374`).
  "B captures" in the test means: with `ops_alert` running its real window and credit logic and Sentry stubbed to return event ids, outage A then outage B (no `scrubbed` row between, same kind, 20 minutes apart on a fake clock) produces two admitted pages and two credited captures. Add the matching mutant (a cause without the tag) and see the test go RED.
- **Read failures (F6):** count consecutive failed reads (a raise in the read, or `asyncio.TimeoutError` of the whole reader). Page `mt5_terminal_scrub` / `reader_failed` at a small threshold (`_READER_FAILED_THRESHOLD = 3`, about 30 minutes at the 600 s default poll interval, `_MT5_SESSION_POLL_INTERVAL_DEFAULT_S`), once per episode; the first successful read afterwards sends one `recovered_from_reader_failed`. The counter must be fed from BOTH sites: the reader's own outer handler, and the monitor's `except asyncio.TimeoutError` arm around `read_unscrubbed_validation_terminal` (`mt5_session_monitor.py:402-412`), because a reader cancelled by `READ_TICK_BOUND_S` cannot update its own state. This mirrors what Phase 245 did for the probe (the arm logs ERROR and feeds `note_outage_reading` a `tick_deadline` reading, `mt5_session_monitor.py:393`). Expose a small module function the arm calls; do not add a second `wait_for` there (the 245 comment forbids it).
- **Reader tick bound:** `READ_TICK_BOUND_S` must still cover the worst case after the change (read, restart-check read, delivery wait, close). A cursor batch does not add awaits per row beyond the page call; keep one read per tick and add the two `ops_alert_open` bounds only if `reader_failed` recovery uses them (it does not, by the recommendation above).

### Pattern 7: Match-engine body status (ALRT-08)

The vocabulary, read this session from `analytics-service/routers/match.py`:
- statuses returned by `cron_recompute`: `"status": status_value` with `total_failure`, `degraded`, `ok` (`:3542-3563`); `"status": "partial"` (`:3519`); `_early_return("no_allocators", ...)` (`:3321,3323`); `_early_return("empty_universe", reason="empty_universe")` (`:3347`); `return _early_return(_kill_switch_state, disabled=True)` where the state is `disabled` or `kill_switch_unavailable` (`:289-290`); and the mid-run abort returns `"status": mid_run_kill_switch_state` (`:3477`).
- `status` is the FIRST key of every literal and of `_early_return`'s dict (`:3203-3211`), and FastAPI serialises compactly. Worst-case known body: `{"status":"kill_switch_unavailable","processed":0,"skipped":0,"failed":0,"retention_deleted":0,"duration_s":4.53,"next_cursor":"<uuid>","disabled":true}` is 182 characters (measured this session with one-digit counters), against the 200-character cap `left(coalesce(h.content, ''), 200)` in `CRON_OBS_SQL` (`cron-obs.mjs:179`). Real PROD bodies are about 150 (CONTEXT). A larger `processed`/`skipped` count or a longer future field can push a body past 200, so a truncated head must not go through `JSON.parse`.

Judge (pure, in `judgeCronObs`, only for a run whose response is 2xx, after the existing transport and status-code checks): extract `status` by (a) `JSON.parse` of the head when it parses, else (b) a regex for `"status"\s*:\s*"([a-z_]+)"` over the head. Then: `total_failure`, `degraded`, `kill_switch_unavailable`, `empty_universe` -> defect `cron-body-failed`; `ok`, `partial`, `disabled`, `no_allocators` -> healthy (log the status); no extractable status, an empty body, or any other status string (including a future one, and `skipped`, which is a DIFFERENT endpoint's status at `match.py:2710`) -> defect `cron-body-unreadable`, because an unreadable body must never read green. Each kind needs a remedy of at least 40 characters, distinct from every other remedy of the arm (checked by the self-test, `run.mjs:1502-1509`).

**The existing green fixtures all carry `{"ok":true}` as the body** (`fixtures/cron-obs/ok.json` and the others in that directory), which has no `status`. Under the new rule every one of them reddens. Rewrite their `contentHead` to a realistic `{"status":"ok",...}` body in the same commit, keeping every fixture isolating exactly one defect (`401.json`, `timed-out.json` and `no-response.json` are not judged on body because they are not 2xx rows).

**Open question for the founder-ruled rule (not a departure):** `partial` is orthogonal to failure by the route's own comment ("never that anything failed", `match.py:3492,3539`), but the `has_more or budget_exhausted` return is reached with whatever `failed` count accumulated. The founder rule lists statuses only; the recommendation is to follow it literally and record `failed > 0` on a `partial` body as an accepted limit (Open Question 5).

**"The check is in the prober cadence manifest, so its absence pages" is already true** [VERIFIED this session]: `scripts/prod-prober/cron-manifest.json` carries `match_engine_cron` (jobid 1, `0 * * * *`, command `SELECT public.match_engine_cron_tick();`) and `ops_staleness_check` (jobid 44, `40 * * * *`, command `SELECT public.ops_staleness_check();`); the cron-drift arm pages a missing or changed job; cron-obs pages zero eligible runs in its window as `cron-no-observation` (`cron-obs.mjs:407-418`); `prod_prober_cadence_check` (jobid 41) pages a silent prober. No manifest change is needed and none must be hand-edited (a new job would be re-captured with `--capture-manifest`, not edited). One thing is NOT pinned and should be: `cron-obs.mjs` hard-codes the string `match_engine_cron` in `CRON_OBS_SQL` and in `judgeCronObs`, while the ledger job is bound to the manifest by `LEDGER_FANOUT_JOB` and a wiring test. Add the same binding for the match job (a constant plus a wiring pin), so a rename cannot make the arm read zero jobs behind a green fixture.

### Pattern 8: Strategy-mode freshness (founder rule)

A third exported statement, ONE statement, SELECT-only, text out, nothing cast to `date` in SQL, no id leaves the database:

```sql
-- illustrative; every column named here is quoted in "Verified in-repo values" below
WITH kn AS (SELECT r.api_key_id, max(r.date) AS newest FROM public.csv_daily_returns r
             WHERE r.api_key_id IS NOT NULL GROUP BY r.api_key_id),
     sn AS (SELECT r.strategy_id, max(r.date) AS newest FROM public.csv_daily_returns r
             WHERE r.strategy_id IS NOT NULL GROUP BY r.strategy_id)
SELECT left(md5(s.id::text), 8) AS tag, left(md5(s.api_key_id::text), 8) AS key_tag,
       coalesce(to_char(kn.newest, 'YYYY-MM-DD'), '') AS key_newest,
       coalesce(to_char(sn.newest, 'YYYY-MM-DD'), '') AS strategy_newest
  FROM public.strategies s
  LEFT JOIN kn ON kn.api_key_id = s.api_key_id
  LEFT JOIN sn ON sn.strategy_id = s.id
 WHERE s.api_key_id IS NOT NULL AND s.status <> 'archived'
 ORDER BY 1
```

The founder's `api_key_id IS NULL` on the strategy-mode side is implied by the table's `csv_daily_returns_source_xor` check (exactly one of `strategy_id` and `api_key_id` is set), so `strategy_id IS NOT NULL` selects strategy-mode rows. The statement carries no write token and not the `headers` or `job_run_details.status` tokens, as the self-test requires (`run.mjs:2232-2259`).

Judgement, in a pure function beside `judgeFreshness`, reusing `FRESHNESS_BOUND_DAYS` (= 2) and the same day arithmetic (`dayNumber`):
- `gap = keyNewest - strategyNewest` in whole UTC days; `gap <= FRESHNESS_BOUND_DAYS` is fresh; larger pages `freshness-stale` with subject `strategy#<tag>` and a detail that names the key tag, the two newest days, the gap and the bound. No value other than a tag, days and counts.
- **Nothing pages twice (precise rule):** build the set of key tags that raised a `freshness-stale` defect in the SAME run's key-mode pass. A strategy whose `key_tag` is in that set is NOT paged; it is counted `suppressedByKey` and logged. A key that is merely covered (stated days or an anchor reason) is not in the set, so its strategies still page. Rationale: the key page already names the derive fault for that key; once the key recovers, a strategy still trailing pages on the next run.
- A strategy whose key has no key-mode rows (`key_newest` empty): not judgeable, counted `noKeySeries`. A strategy with no strategy-mode rows (`strategy_newest` empty): counted `noStrategySeries`, NOT paged (a draft or newly linked strategy legitimately has none, and the founder rule is stated over "newest strategy-mode day"; Open Question 6 asks whether an unseen series should page). To keep this from reading green when nothing is judged, add the arm's existing discipline: if strategies are in scope and none was judged (fresh, stale or suppressed), raise a `measure-fail` on subject `freshness strategies`; and cross-check the scope count against the rows parsed, as the key-mode path does (`freshness.mjs:445-453`).

Wiring facts that are easy to miss: `fixtureSql` routes by substring and the existing `csv_daily_returns` branch answers the per-key statement (`run.mjs:1063-1090`), so the new statement needs a branch placed BEFORE it keyed on a token only it contains (for example `public.strategies`); `ARM_FIXTURE_TABLE`'s freshness entry has `greenSeamCalls: 2` and moves to 3; `SQL_ARM_MODULES` already includes freshness, so the new constant is read-only-checked automatically.

### Pattern 9: The ops_staleness observer reader in cron-obs

A step in `cron-obs.mjs`, run unconditionally like `judgeLedgerFanout` (`:495-563`), reading ONE row of counts:

- `runs`: observer rows with `completed_at` in the last 3 hours (an hourly job must show at least 2, the ledger constant `LEDGER_FANOUT_MIN_RUNS = 2`'s reasoning); fewer is `cron-ops-staleness-absent`. A RAISE anywhere in the function leaves no row, so absence is exactly the evidence the old header comment claimed ("that absence is itself the next tick's evidence"), now read by code.
- `delivery_failed`: rows in the last 11 hours whose `metadata.delivery_cause` is not null; any is `cron-ops-staleness-delivery-failed`. Window rationale: the prober's own delivery is best-effort (measured maximum gap 7.13 h and the 10 h 25 min `c_contact_ceiling`, `20261127130000...sql:260-278`), so a failure row must stay visible at least as long as the prober can be silent; 11 hours is just over that ceiling (A5).
- Counts only leave the database; `metadata` is never selected whole.

Self-test wiring: add the new statement's branch to `fixtureSql` BEFORE the generic `public.cron_runs` branch (which answers the prober's own contact write, `run.mjs:1047-1057`) keyed on `ops_staleness_check`; `greenSeamCalls` for cron-obs moves from 3 to 4; both new kinds need an `ARM_FIXTURE_TABLE` red fixture, a `KIND_ASSERTIONS` entry with a literal `kind === "..."`, a `REMEDIES` entry and a `DEFECT_KINDS` entry; `SELF_TEST_SCENARIOS` (109 today) moves by exactly the number of scenarios added; the wiring test's `EXPECTED_DEFECT_KINDS` (`prod-prober-wiring.test.ts:850`) and its `expect(SELF_TEST_SCENARIOS).toBe(109)` (`:1943`) move in the same commit. Total new kinds: `cron-body-failed`, `cron-body-unreadable`, `cron-ops-staleness-absent`, `cron-ops-staleness-delivery-failed` (strategy freshness reuses `freshness-stale`). `ARMS_FLOOR` (5, `run.mjs:152`) does not move.

### Anti-Patterns to Avoid

- **RAISE after a post** (loses the alerts and the row). Raises stay before the first post.
- **A failure predicate written with `>=`, `=` or a bare boolean over a nullable column.** Use `IS NOT TRUE` / `IS NULL` explicitly; a NULL `status_code` is a failure.
- **Marking an episode paged on a queued request.** State follows confirmed (or pending) delivery.
- **Putting tags in `ops_alert` `detail`.** `scrub_alert_detail` mangles digit runs; use `extra_tags`.
- **Per-key `cause` strings for simultaneous keys.** One fingerprint per hour per Sentry rule; group in one post.
- **A page variant that skips the window to fix N3.** The Sentry credit logic still swallows it.
- **A data-reading `DO` verify block.** `scripts/lint-migration-data-dependence.mjs` refuses it with no opt-out; the verify block reads catalogues only.
- **Editing `cron-manifest.json` by hand**; re-capture with `--capture-manifest` after an apply if a job ever changes (none does here).
- **Editing an applied migration** (`20261127130000` stays byte-for-byte).

## Don't Hand-Roll

| Problem | Don't build | Use instead | Why |
|---------|-------------|-------------|-----|
| Outbound delivery confirmation | A second HTTP client or a callback endpoint | `net._http_response` joined by request id | The only place pg_net records the outcome; `cron.job_run_details.status` records enqueueing |
| An independent failure signal | A new alert channel | The prober issue path (`incident.mjs`: one issue per incident, kind-independent) | Already emails the founder; a new channel would need a new credential |
| Episode state | A state table | Observer-row metadata read back by the next tick | Durable, admin-only, no migration beyond the function |
| Alert dedup in Python for the SQL episodes | A second window in `ops_alert` | The SQL transition table above | The CONTEXT decision; `ops_alert`'s window stays the sustained-outage bound for MT5 |
| Public-safe key identity | Raw ids or labels | `left(md5(id::text), 8)` / Python md5 `[:8]` | Same shape as the freshness arm; 32 bits of a 122-bit random id |
| Read-only SQL discipline in the prober | Per-arm checks | The existing self-test scenario over every `*_SQL` constant | Rejects write tokens, `headers`, `job_run_details.status`, `;` |
| Gate-twin machinery | New harness | `RED-UNDER-M` objects executed by `scripts/mutation-runner` | The floors, first-failure rule and restore leg already exist |

**Key insight:** every one of the five readers is blind because it reads a signal that is an intermediate (a queued id, the newest row, a counter, a status code) instead of the outcome. The cure in each case is to read the outcome from where it lives and to make the reader's own failure a row someone else reads.

## Runtime State Inventory

Not a rename/refactor phase. The state this phase creates or changes, so the planner does not miss it:

| Category | Items | Action |
|----------|-------|--------|
| Stored data | `cron_runs` rows under `ops_staleness_check` gain `metadata.posts`, `episode`, `delivery_*`; `cron_sync` rows gain `run_failed`, `non_ok_key_tags`. Rows written before each deploy lack the keys | No backfill. Readers treat an absent key as "no information" (never as healthy-confirmed, never as failed): no key pages until two post-deploy heartbeats exist |
| Live service config | pg_cron job 44 command and schedule unchanged; no new job; Sentry rule filters on `ops_alert_event` only | None. The manifest row is byte-equal |
| OS-registered state | None | None |
| Secrets/env vars | The function keeps reading `analytics_service_key` from the Vault and `analytics_service_url` from `system_settings` | None |
| Build artifacts | `supabase/schema/functions/ops_staleness_check.sql` snapshot; `supabase/schema/baseline.sql` and `baseline-carried-migrations.txt` after the PROD apply | Regenerate the snapshot in the migration PR; re-dump PR after the PROD apply (pre-authorized) |

## Common Pitfalls

### Pitfall 1: The gate's single transaction freezes `now()`
**What goes wrong:** every arm's observer row has the same `completed_at`; "previous row" picks an earlier arm's row, and a grace comparison against `now()` reads 0 seconds.
**How to avoid:** delete earlier observer rows at the start of each delivery arm and plant the previous row at an explicit offset; name this in the arm header.
**Warning signs:** an arm passes alone but fails after another.

### Pitfall 2: Twins are counted over the raw migration text
**What goes wrong:** every `RED-UNDER-M` edit twin counts its `find` needle in the raw file, header comments included. Three twins (S10, W1, K1) carry `"occurrences":4,"nth":4` today only because the 242 migration holds four bodies (`test_ops_staleness_check.sql` lines 693, 818, 867). In a one-body migration they become `occurrences:1` with no `nth`, and any new needle that also appears in a header comment miscounts. Needles for the rewritten arms must be unique.
**How to avoid:** re-point all 16 existing `RED-UNDER-M` twins (the `file` field names `20261127130000_cron_destinations_exact.sql`) to the new file in one pass and run `node scripts/mutation-runner/run.mjs --file supabase/tests/test_ops_staleness_check.sql`; S4 and S5 change MEANING (two plain `error` rows no longer page; see arm plan) so their twins are rewritten, not re-pointed. The G1 twin (a `sql` step, not an edit) stays as is.

### Pitfall 3: Migration filename collides with two tests
`analytics-service/tests/test_ops_staleness_parity.py::_migration_text` globs `*_ops_staleness_check.sql` and asserts exactly one match; `src/__tests__/outagealert-migration-schedules-nothing.test.ts` filters `f.endsWith("_ops_staleness_check.sql")` and asserts exactly one. A new file with that suffix breaks both. Name it with a different suffix (for example `<stamp>_ops_staleness_delivery_and_episodes.sql`). Two follow-ups: (a) the parity test reads the 20261020 text, which is no longer the live definition since 242 (its constants did not change, so it still passes); retarget it to the NEWEST migration that defines the function so it follows the live body; (b) no existing test scans the new file for a pg_cron schedule or unschedule call (`test_3a_no_schedule_in_any_phase_migration` selects closed timestamp windows ending before this stamp), so add the new suffix as a second subject in the TypeScript census, keeping the original. The new migration must not contain the dotted schedule call even in comments.

### Pitfall 4: Verify block against a lane that may lack pg_net
A catalogue-only assertion that `net._http_response` has the five columns the function reads and that the migration owner holds SELECT is valuable (it is the only apply-time proof of the real schema and privilege, since the stand-in cannot give it), but a lane without `net` would fail the apply. Measure first whether the local-stack lane (`scripts/local-stack/run.sh up`) has `net._http_response` (it replays this migration over the PROD dump). If it does, assert unconditionally. If it does not, assert only when `to_regclass('net._http_response') IS NOT NULL` and RAISE NOTICE the skip by name, and record that as an accepted limit. Never read rows in the verify block.

### Pitfall 5: Censuses that move with a new arm
Adding arms to `test_ops_staleness_check.sql` moves, at least: its own `ALL N ARMS EXECUTED` sentinel line (integer and roster); `ARMS_FLOOR` in `scripts/mutation-floors.mjs` by the number of new biting arms (read by symbol: `grep -nE '^export const (FILES_FLOOR|ARMS_FLOOR|WAIVED_CEILING)' scripts/mutation-floors.mjs`; `FILES_FLOOR` does not move for an existing file); the per-file row `file test_ops_staleness_check.sql: sections 16 / judged 16 / annotated 16 / waived 0 / biting 16` in `src/__tests__/mutation-runner-floors.test.ts:2452` and the arm/step totals in that file and in `mutation-annotation-parser.test.ts` (`armsSeen`, `stepsSeen`); the sql-tests sentinel accounting in `.github/workflows/ci.yml` (the per-file table row `test_ops_staleness_check.sql 16` and its own ARMS_FLOOR) re-derived by `src/__tests__/contracts/ci-anti-skip-gate.contract.test.ts` and `drift-check-scripts.test.ts`; and `gate-family-meta.test.ts`. Do not do arithmetic: run the full runner once (`node scripts/mutation-runner/run.mjs`, the CI form) and read each figure off its output, then `grep -a` for the old figure across all of these. No new gate FILE is added by the recommended split, so file-count censuses (`lint-sql-gates` scanned-file count) do not move.

### Pitfall 6: Deploy order
A recovered post sent to a route that predates `event` is accepted (pydantic ignores unknown fields) and PAGED AS AN OUTAGE; `subjects` is dropped silently. The migration must therefore merge after the Python route has deployed, and the SQL's `run_failed`/`non_ok_key_tags` reads need two post-deploy daily heartbeats before any key page, so ship the route plan at least two days before the migration if the first key page matters, and in any case first. The prober plans have no ordering constraint (a count of zero for a metadata key that does not exist yet is the safe answer).

### Pitfall 7: Prober fixtureSql routing
See Patterns 8 and 9: the new cron_runs read and the new `csv_daily_returns` read both match an EARLIER branch and silently get the wrong answer. A scenario that "passes" because the wrong branch answered is the failure this self-test exists to prevent; give each new statement a distinct token branch placed first and assert the green seam-call count.

### Pitfall 8: ALRT-04 pin edits
The pin (`analytics-service/tests/test_alert_path_handlers_log_at_error.py`) fails on a STALE allowlist key (rule R4), so the entries must leave in the same change that moves the arm. Entries that leave: `mt5_validation_liveness._scrub_restart_recovery:Exception@ops_alert_open.read_open_page`; `mt5_validation_liveness.read_unscrubbed_validation_terminal:Exception@_read_newest_scrub_row` and its `/fallback`; `mt5_session_monitor.run_mt5_session_monitor_tick:asyncio.TimeoutError@read_unscrubbed_validation_terminal`. Keys encode the first awaited call of the `try` body, so replacing `_read_newest_scrub_row` changes the key text: re-derive keys by running the pin, never by hand. `mt5_validation_liveness._parse_completed_at:ValueError@datetime.fromisoformat` is justified on its own merits ("a malformed stored timestamp reads as unknown") and its reason string names Phase 246 as owner; keep the entry only if the function survives, and reword the reason to drop the ownership claim. `_PHASE_246_SCRUB_READER` constant is deleted with its last user. Phase 245's hand-off also says `tests/test_mt5_validation_liveness.py::test_a_read_that_raises_is_logged_at_WARNING_and_nothing_raises` (`:1094`) pins today's WARNING exactly and must be edited with the pin, `page`'s three IN-06 fallbacks log one ERROR literal each and must stay, and 246 must keep plan 02's credit block in `page` (`245-03-SUMMARY.md` "Hand-off to Phase 246").

### Pitfall 9: A `key_revoked` key disappears from the next heartbeat
The sync deactivates a key on credential-class validation errors, so the next heartbeat no longer contains it and the SQL would send a "recovered" notice for a key that was merely deactivated. The recovered detail must say the tag is no longer non-ok (cleared), not that the key is healthy (Open Question 7).

### Pitfall 10: `pg_net.ttl` and `unknown`
If `pg_net.ttl` is set below the tick interval, every previous post reads `unknown`; the check then never detects a failure and nothing says so. The function writes `delivery_unknown` into the row; the plan should have the post-apply PROD read print the TTL (as cron-obs already prints it every run, `cron-obs.mjs:572-596`) so a degenerate TTL is visible.

## Code Examples

Only patterns whose every value is quoted in the next section appear here; all are skeletons, not final text.

### Delivery classification (SQL, NULL-safe)
```sql
-- v_prev_ids: bigint[] read from the previous observer row's metadata->'posts'
-- columns of net._http_response per the pg_net docs: id, status_code, timed_out, error_msg, created
SELECT count(*) FILTER (WHERE r.id IS NOT NULL
                          AND r.status_code BETWEEN 200 AND 299
                          AND r.timed_out IS NOT TRUE AND r.error_msg IS NULL) AS delivered,
       count(*) FILTER (WHERE r.id IS NOT NULL
                          AND NOT (r.status_code BETWEEN 200 AND 299
                                   AND r.timed_out IS NOT TRUE AND r.error_msg IS NULL)) AS failed
  FROM unnest(v_prev_ids) AS p(id)
  LEFT JOIN net._http_response r ON r.id = p.id;
```
`NOT (NULL AND ...)` is NULL for a NULL `status_code`; write the failed branch as `r.status_code IS NULL OR r.status_code NOT BETWEEN 200 AND 299 OR r.timed_out IS TRUE OR r.error_msg IS NOT NULL` so NULL is a failure, and test it with a row of NULL status.

### Row-identity cause (Python)
```python
# `_SCRUB_KINDS` is the closed kind set (imported at mt5_validation_liveness.py:106-112)
def _row_cause(kind: str, row_id: object) -> str:
    tag = hashlib.md5(str(row_id).encode(), usedforsecurity=False).hexdigest()[:8]
    return f"{kind}:{tag}"[:64]
```

### Body status extraction (prober, truncation-safe)
```js
// contentHead is regexp_replace(left(content, 200), '\s+', ' ', 'g'); status is the first key of every body
function bodyStatus(head) {
  try { const o = JSON.parse(head); if (o && typeof o.status === "string") return o.status; } catch {}
  const m = /"status"\s*:\s*"([a-z_]+)"/.exec(head);
  return m ? m[1] : null;
}
```

## State of the Art

| Old approach | Current approach | When changed | Impact |
|--------------|------------------|--------------|--------|
| "No row means the tick failed" (header comment of `20261127130000...sql:379-385`) | Absence is read by the prober step; the delivery outcome is read by the next tick | This phase | The comment is rewritten ("Corrected to describe the code that now reads it", CONTEXT) |
| `timed_out` as the transport-failure flag | NULL-safe predicate over `status_code`, `error_msg`, `timed_out` | pg_net 0.14.0 `timed_out` always NULL [CITED: pg_net issue 180] | A timeout with NULL `timed_out` still fails |
| Phase 245: a capture inside the rule interval is not credited | Row-identity cause for scrub pages | 245 round 1/2 | Window bypass alone cannot deliver B |

**Deprecated/outdated:** the cause name `two_consecutive_errors` (two plain `error` heartbeats are no longer a page); `REQUIREMENTS.md`'s "covers: L2255" pointer (the entry is at `TODOS.md:1831-1833`); the 242 header sentence about absence (corrected in the new file's header; the old migration is not edited).

## Verified in-repo values (quoted verbatim, path and line)

| Claim | Source | Verbatim |
|-------|--------|----------|
| Latest `ops_staleness_check` body | `grep -alE "FUNCTION (public\.)?ops_staleness_check" supabase/migrations/*.sql` this session returned `20261020120000_ops_staleness_check.sql` and `20261127130000_cron_destinations_exact.sql`; body at `20261127130000...sql:495-717` | `CREATE OR REPLACE FUNCTION public.ops_staleness_check()` ... `AS $ops$` |
| Observer INSERT before posts | `20261127130000...sql:614-632` | `INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status, error, metadata)` |
| `v_req` discarded | `:530,692,711` | `v_req BIGINT;` ... `) INTO v_req;` (twice, overwritten) |
| `two_consecutive_errors` | `:563-564` | `ELSIF v_cs_errs >= 2 THEN` / `v_cs_cause := 'two_consecutive_errors';` |
| `cron_runs` status values | `supabase/schema/baseline.sql:14617` | `CONSTRAINT "cron_runs_status_check" CHECK (("status" = ANY (ARRAY['running'::"text", 'ok'::"text", 'error'::"text"])))` |
| `cron_runs` columns | baseline.sql (`CREATE TABLE IF NOT EXISTS "public"."cron_runs"`) | `"id" "uuid"`, `"cron_name" "text" NOT NULL`, `"started_at"`, `"completed_at"`, `"status" "text"`, `"error" "text"`, `"metadata" "jsonb"` |
| `cron_runs` RLS | baseline.sql:18325-18334 | `ALTER TABLE "public"."cron_runs" ENABLE ROW LEVEL SECURITY;` / `CREATE POLICY "cron_runs_admin_read"` / `CREATE POLICY "cron_runs_service_role"` |
| Series source XOR | baseline.sql:14638 | `CONSTRAINT "csv_daily_returns_source_xor" CHECK (("num_nonnulls"("strategy_id", "api_key_id") = 1))` |
| Strategy status values | baseline.sql:14464 | `CONSTRAINT "strategies_status_check" CHECK (("status" = ANY (ARRAY['draft'::"text", 'pending_review'::"text", 'published'::"text", 'archived'::"text", 'private'::"text"])))` |
| Unique day per key and per strategy | baseline.sql:16790,16794 | `CREATE UNIQUE INDEX "csv_daily_returns_api_key_date_key" ... ("api_key_id", "date")` ; `"csv_daily_returns_strategy_date_key" ... ("strategy_id", "date")` |
| Match-engine kill-switch states | `routers/match.py:289-290` | `KILL_SWITCH_DISABLED = "disabled"` / `KILL_SWITCH_UNAVAILABLE = "kill_switch_unavailable"` |
| Match statuses | `routers/match.py:3321,3347,3519,3542,3563` | `_early_return("no_allocators", wrapped=True)` ; `_early_return("empty_universe", reason="empty_universe")` ; `"status": "partial",` ; `status_value = "total_failure"` ; `"status": status_value,` |
| `_early_return` first key | `routers/match.py:3203` | `"status": status,` |
| Heartbeat problems | `routers/cron.py:2087,2099,2109` | `problems.append("no_strategy_backed_keys")` ; `problems.append("no_key_synced")` ; `error = "cron_sync reported problems: " + " ".join(parts)` |
| Non-ok statuses | `routers/cron.py:181-188` | `_NON_OK_STATUSES: set[str] = {"error", "timeout", "key_revoked", "transient_failure", "partial", "held",}` |
| Results cap | `routers/cron.py:120` | `RESULTS_CAP = 50` |
| Alert sources/events/cause | `services/ops_alert.py:86-105` | `"mt5_terminal_scrub",` ... `"cron_sync",` ; `OPS_ALERT_EVENTS: Final = frozenset({"outage", "recovered"})` ; `OPS_ALERT_CAUSE_RE: Final = "[a-z0-9_:.-]{1,64}"` |
| Window | `services/ops_alert.py:111,128` | `OPS_ALERT_WINDOW_S: Final = 3600.0` ; `SENTRY_RULE_ACTION_INTERVAL_S: Final = 3600.0` |
| Route body | `routers/cron.py:2930-2948` | `class ProberCadenceAlert(BaseModel):` ... `cause: str \| None = None` |
| Route event hardcode | `routers/cron.py:3009` | `event="outage",` |
| cron-obs constants | `scripts/prod-prober/arms/cron-obs.mjs:131,134,179` | `const SCAN_WINDOW_SECONDS = 3 * 60 * 60;` ; `const IN_FLIGHT_GRACE_SECONDS = 120;` ; `regexp_replace(left(coalesce(h.content, ''), 200), '\\s+', ' ', 'g') AS content_head` |
| Freshness bound | `scripts/prod-prober/arms/freshness.mjs:85` | `export const FRESHNESS_BOUND_DAYS = 2;` |
| Arm registry | `scripts/prod-prober/run.mjs:152,232` | `export const ARMS_FLOOR = 5;` ; `export const ARMS = [PYAPI06_ARM, CRON_OBS_MOD.ARM, CRON_DRIFT_MOD.ARM, MT5_MOD.ARM, FRESHNESS_MOD.ARM];` |
| Self-test count | `scripts/prod-prober/run.mjs:155` | `export const SELF_TEST_SCENARIOS = 109;` |
| Banned SQL tokens | `scripts/prod-prober/run.mjs:2238` | `const WRITE_TOKENS = /\b(INSERT\|UPDATE\|DELETE\|ALTER\|CREATE\|DROP\|TRUNCATE\|GRANT\|REVOKE\|COPY)\b/i;` |
| Manifest rows | `scripts/prod-prober/cron-manifest.json` | `'jobid': 1, 'jobname': 'match_engine_cron', 'schedule': '0 * * * *'` ; `'jobid': 44, 'jobname': 'ops_staleness_check', 'schedule': '40 * * * *'` ; `'jobid': 43, 'jobname': 'cron-sync-trades', 'schedule': '10 0 * * *'` |
| ALRT-04 pin keys that leave | `tests/test_alert_path_handlers_log_at_error.py:461-497` | `"@ops_alert_open.read_open_page": _PHASE_246_SCRUB_READER,` ; `"@_read_newest_scrub_row": _PHASE_246_SCRUB_READER,` ; `"@_read_newest_scrub_row/fallback": _PHASE_246_SCRUB_READER,` ; `"@read_unscrubbed_validation_terminal": _PHASE_246_SCRUB_READER,` |
| Monitor reader arm | `services/mt5_session_monitor.py:402-412` | `except asyncio.TimeoutError:` / `logger.warning(` / `"mt5 session monitor: the scrub-row reader did not complete "` |
| Reader select | `services/mt5_validation_liveness.py:381-388` | `.select("id,completed_at,metadata")` ... `.limit(1)` |
| Poll interval | `services/mt5_session_monitor.py:177-178` | `_MT5_SESSION_POLL_INTERVAL_CEILING_S: Final[float] = 3600.0` ; `_MT5_SESSION_POLL_INTERVAL_DEFAULT_S: Final[float] = 600.0` |
| Wrong-suffix tests | `analytics-service/tests/test_ops_staleness_parity.py` ; `src/__tests__/outagealert-migration-schedules-nothing.test.ts` | `matches = sorted(_MIGRATIONS.glob("*_ops_staleness_check.sql"))` ; `const SUFFIX = "_ops_staleness_check.sql";` |
| Fixture 34 note | `scripts/pg-lane/fixtures/34-fixture-pg-net-stand-in.sql:32-34` | ``net._http_response` is deliberately NOT modelled here`` |

## Answers to the nine planning questions (index)

1. **Delivery (ALRT-05):** Patterns 1-3 and 9; test driving in Pattern 2; arms below. Definer privilege: `net` grants USAGE to PUBLIC and `anon`/`authenticated` inherit SELECT on `net._http_response` at the database level, not exposed through the Data API [CITED: pg_net docs], so a postgres-owned definer can read it; PROD ownership of the function is [ASSUMED] pending Wave 0. Pruned row: `unknown`, not failure.
2. **Outside reader:** a cron-obs step (Pattern 9), not a new arm. Self-test, fixtures, kinds, public issue path: Pattern 9 and "Prober touch points".
3. **Paging level (ALRT-07):** Patterns 3-5. `cron_runs.metadata` readers (grep this session, excluding CHANGELOG, TODOS, docs, `.planning`, migrations, `node_modules`): no `src/` runtime reader; Python services that read their OWN named rows (`mt5_*`, `ops_alert_open`); `scripts/check-gdpr-export-coverage.ts` lists the table (a coverage manifest, not a metadata reader); prober cron-obs counts rows. RLS is admin-read plus service-role (`baseline.sql:18325-18334`) and `test_cron_runs_rls.sql` pins anon/authenticated denial. The prober never selects `metadata`.
4. **Scrub reader (ALRT-06):** Pattern 6. Tests that pin the current shape: `analytics-service/tests/test_mt5_validation_liveness.py` (reader tests at `:680,711,728,752,766,786,798,831,880,985,1009,1033,1051,1094,1109,1176`), `tests/test_alert_path_handlers_log_at_error.py`, `tests/test_mt5_session_monitor.py` (`:2371` stubs the reader), `tests/test_ops_alert.py` (window), `tests/test_mt5_outage_alert.py`.
5. **Match engine (ALRT-08):** Pattern 7; the cadence leg is already true.
6. **Strategy freshness:** Pattern 8.
7. **Migration lane:** next section.
8. **Validation Architecture:** below.
9. **Plan split:** below.

## Migration lane

- **Timestamp:** `YYYYMMDDHHMMSS`, 14 digits, strictly greater than the highest on `origin/main` at pick time (today `20261201090000_okx_legacy_fill_fee_sign.sql`, and `gh pr list` showed no open PR carrying a migration this session). Re-pick from `origin/main` before the single CI run. Filename must not end `_ops_staleness_check.sql` (Pitfall 3).
- **Body:** re-base on `20261127130000...sql:495-717` byte for byte apart from the delta: destination allow-list `c_allowed_origins` equality, the four-character blank-key trim `btrim(v_key, E' \t\r\n')`, the RAISE messages (never echo the url), `SET search_path = public, pg_catalog`, `SECURITY DEFINER`, `REVOKE ALL ... FROM PUBLIC, anon, authenticated, service_role`. Re-measure with the `grep -alE` above immediately before authoring.
- **Header:** two things the 242 file's header does that this one must too: the `prod-body-ack` pragma for VAC-04 and the ack provenance. Measured this session: `node scripts/sql-body-normalize.mjs --diff-bodies supabase/schema/functions/ops_staleness_check.sql supabase/schema/baseline.sql` prints `MATCH	ops_staleness_check	0	5f9da146...	5f9da146...	0`. The acked hash is the `live` column (fifth field) and is earned only if VAC-04 on the PR reports the same hash for PROD; re-measure after fetching, never edit a pragma to match a log. Expect `baseline-content-drift-check` DRIFT for this one function until the post-apply re-dump merges (no allowlist row is added), and VAC-08 (`test-db-drift`) red for the new ledger row until `apply-test` runs.
- **Verify block:** catalogue only (Pitfall 4): one overload, no arguments, `SECURITY DEFINER`, pinned search_path, owner-alone EXECUTE, both origins present as quoted literals in the comment-stripped body, the two `net._http_response` checks. It asserts neither the guard lines nor the post lines nor the delivery predicate (gate twins edit exactly those; an assertion over them would abort the mutated apply and score as a defect instead of a bite, as the 242 header explains).
- **Down file:** `supabase/migrations/down/<stamp>-rollback.sql`, manual and off the auto-apply path, one `--single-transaction` psql run, marker query first, a precondition and a postcondition over catalogues, ledger row left in place with the note about `migration repair --status reverted` (copy the structure of `down/20261127130000-rollback.sql`). It restores the 242 body.
- **Snapshot:** `npm run schema:functions` regenerates `supabase/schema/functions/ops_staleness_check.sql` (`@generated`, "DO NOT EDIT BY HAND"); only that file should change; the `-- source migration:` line then names the new file.
- **Lints:** `lint-migration-data-dependence.mjs` (no data-reading `DO` guard), `lint-app-guc.mjs` (its `DETECT_RE` matches `current_setting('app.` only; `current_setting('pg_net.ttl', true)` is not an app GUC), `lint-sql-gates.mjs --self-test` (7 rules; R1 flags exception-handler probes in the gate corpus, so new gate arms use the existing arm idiom), `check-planning-hygiene`.
- **Reaches TEST and PROD:** merge to main, `supabase-migrate.yml` `apply-test` (shared TEST, advisory key `61616158`, marker query first), then PROD auto-apply once `apply-test` succeeds (no human gate since 2026-09-23). Never `supabase db push` from this checkout. Review (`migration-reviewer`, `rls-policy-auditor`, no MEDIUM+) happens BEFORE the merge. Post-apply PROD verification read through the Supabase MCP with the marker query first: the function body hash equals the new snapshot's (`--diff-bodies`), the first post-apply observer row carries `delivery_checked`/`posts` keys, and (after one tick that posted) the `net._http_response` rows for the recorded ids. A baseline re-dump PR follows the PROD apply (`scripts/baseline-redump.mjs`; pre-authorized; it regenerates `baseline.sql` and `baseline-carried-migrations.txt` in the SAME commit).
- **Shared-TEST caution:** TEST mirrors PROD's catalogue, not its data, so the verify block must pass on empty tables (it reads none).

## Prober touch points (cron-obs and freshness)

- **Registry and counts:** `DEFECT_KINDS` (+4 kinds), `KIND_ASSERTIONS` (+4 literal `kind ===` entries), `ARM_FIXTURE_TABLE` cron-obs entry (`kinds`, `red`, `greenSeamCalls` 3 -> 4), freshness entry (`greenSeamCalls` 2 -> 3, `red` for the strategy fixtures), `fixtureSql` (two new branches placed before the generic ones), `SELF_TEST_SCENARIOS`, wiring pins. The self-test prints a counted header per scenario and fails at the tail if the printed count differs.
- **Fixtures (new):** cron-obs `body-total-failure.json` (red, `cron-body-failed`), `body-unreadable.json` (red, `cron-body-unreadable`), `ops-staleness-absent.json`, `ops-staleness-delivery-failed.json`; a hand scenario (like the ledger ones, `run.mjs:1595-1700`) driving all eight statuses through `judgeCronObs` (four healthy, four failing) plus an unknown status and a truncated head, because the table loop asserts one defect per fixture. Freshness: `strategy-trails-key.json` (red), `strategy-suppressed-by-stale-key.json` (green: no strategy page, key page present is covered by a combined hand scenario), `strategy-no-series.json`, with the boundary pair (gap 2 fresh, gap 3 pages) as `bound-plus-one.json` does for keys.
- **Public output:** detail strings carry kinds, counts, hours, tags and days only; never a body beyond what cron-obs already prints beside a non-2xx defect (first 200 chars). For the NEW body defects print only the extracted `status` token (lower-case `[a-z_]+`), never the body.
- **Incident path:** any defect makes the run exit 1 and the workflow opens one issue per incident (`incident.mjs`, kind-independent). A narrowed `--arm` dispatch never opens or closes an incident.
- **Existing CRONOBS-SCOPE entry (`TODOS.md:2737`) stays open:** cron-obs still joins by time alone and does not watch `cron-sync-trades`; this phase does not close it and the new step does not use a time-only join.

## Validation Architecture

### Test Framework

| Property | Value |
|----------|-------|
| Frameworks | pytest (analytics-service, run from `analytics-service/` only), vitest (`npm test`), the prober self-test, the pg-lane mutation runner |
| Config files | `analytics-service/pytest.ini`, `analytics-service/pyproject.toml` (mypy `python_version = "3.12"`), `vitest.config.ts`, none for the prober |
| Quick run (per task) | see the per-requirement table |
| Full suite (per wave merge) | `cd analytics-service && pytest -n auto --dist loadgroup` (CI adds `--cov=services --cov=routers --cov=main_worker --cov-report=term-missing --cov-fail-under=80`), `mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py` (the CI command, `ci.yml:4745`, run from `analytics-service/`), `node scripts/prod-prober/run.mjs --self-test`, `node scripts/mutation-runner/run.mjs` (full corpus, the CI form), `node scripts/lint-sql-gates.mjs --self-test`, `npm run lint`, `npx vitest run src/__tests__/prod-prober-wiring.test.ts src/__tests__/mutation-runner-floors.test.ts src/__tests__/mutation-annotation-parser.test.ts src/__tests__/contracts/ci-anti-skip-gate.contract.test.ts src/__tests__/outagealert-migration-schedules-nothing.test.ts src/__tests__/ops-alert-contract-parity.test.ts` |
| Phase gate | full suite green, then `/gsd-verify-work`; every gate shown RED on a neutered copy with its named arm first, restored by `cp` from a byte backup and `cmp`, GREEN again, recorded verbatim in the plan SUMMARY (PROOF-01) |

### Phase Requirements to Test Map

| Req | Behaviour | Test type | Automated command | Failing direction | File |
|-----|-----------|-----------|-------------------|-------------------|------|
| ALRT-05 | A pg_net 401 on the previous tick's request is reported in the observer row; the tick still posts; no RAISE | SQL gate (pg-lane) | `node scripts/mutation-runner/run.mjs --file supabase/tests/test_ops_staleness_check.sql` (diagnostic, exits 2 clean, prints `biting: N`) | neuter the non-2xx comparison, the NULL-status leg, the grace boundary, the TTL boundary, the `check_unreadable` handler: each reddens its own arm first | `supabase/tests/test_ops_staleness_check.sql` (extend) |
| ALRT-05 | Prober reads absent and delivery-failed observer rows | prober self-test | `node scripts/prod-prober/run.mjs --self-test` | fixture for each new kind fires exactly one defect; green fixture zero | `fixtures/cron-obs/*` |
| ALRT-06 | Every row since the last tick is read; B captures after A with the same cause | pytest | `cd analytics-service && pytest tests/test_mt5_validation_liveness.py tests/test_ops_alert.py -x` | mutant: cause without row tag (B uncredited), `limit(1)` restored, cursor not advanced | `tests/test_mt5_validation_liveness.py` |
| ALRT-06 | Consecutive read failures page `reader_failed`; recovery notice; monitor timeout arm feeds the counter | pytest | `cd analytics-service && pytest tests/test_mt5_validation_liveness.py tests/test_mt5_session_monitor.py -x` | threshold off by one; arm not feeding the counter | same + `tests/test_mt5_session_monitor.py` |
| ALRT-06 | Reader arms are at ERROR or a page; pin entries gone | pytest AST pin | `cd analytics-service && pytest tests/test_alert_path_handlers_log_at_error.py -x` | stale allowlist key fails (R4); a WARNING in the reader fails (R1) | `tests/test_alert_path_handlers_log_at_error.py` |
| ALRT-07 | One key failing two syncs pages once, never hourly; recovered once; run failure at cohort level; lost delivery re-posts; aborted newest row does not clear | SQL gate (pg-lane) | same mutation-runner command | neuter once-per-episode carry, the confirmed-delivery rule, the aborted-row guard | `supabase/tests/test_ops_staleness_check.sql` |
| ALRT-07 | Heartbeat carries `run_failed` and `non_ok_key_tags`, closed key set, no id | pytest | `cd analytics-service && pytest tests/test_cron_router.py -x -k Heartbeat` | a raw id in metadata, `run_failed` not set on abort | `tests/test_cron_router.py` |
| ALRT-07 | Route accepts `event`/`subjects`, pages recovered as recovered, rejects a typo with 4xx | pytest | `cd analytics-service && pytest tests/test_prober_cadence_alert.py -x` | `event` ignored (recovered pages as outage) | `tests/test_prober_cadence_alert.py` |
| ALRT-08 | Body status judged under the founder rule; unreadable/unknown is a defect; all-healthy statuses are green | prober self-test | `node scripts/prod-prober/run.mjs --self-test` | neuter the failing set (a failing status reads green), the unknown-status leg, the truncation fallback | `fixtures/cron-obs/*`, `run.mjs` |
| ALRT-08 | The match job name is bound to the manifest | vitest | `npx vitest run src/__tests__/prod-prober-wiring.test.ts` | rename the job in the constant: pin reddens | `src/__tests__/prod-prober-wiring.test.ts` |
| Strategy freshness | Strategy trailing its key by more than 2 pages; gap 2 does not; stale-key suppression; no-series counted | prober self-test | `node scripts/prod-prober/run.mjs --self-test` | neuter `<=` bound, the suppression set, the not-judged guard | `fixtures/freshness/*` |
| Wiring | Kind roster, scenario count, arm floor | vitest | wiring test command above | a kind added without its fixture/remedy/assertion fails | `src/__tests__/prod-prober-wiring.test.ts` |
| Migration | Filename suffix, no schedule call, parity follows live body | vitest + pytest | `npx vitest run src/__tests__/outagealert-migration-schedules-nothing.test.ts` ; `cd analytics-service && pytest tests/test_ops_staleness_parity.py -x` | a second `_ops_staleness_check.sql` file fails both | those two files |

### Sampling Rate
- **Per task commit:** the single focused command for that task's file (table above).
- **Per wave merge:** pytest for touched analytics files plus mypy strict (CI form), the prober self-test, the vitest wiring files, and the SQL gate `--file` run.
- **Phase gate:** the full commands in the Framework row, including a full `node scripts/mutation-runner/run.mjs` read for the floors.

### Wave 0 Gaps
- [ ] Extend fixture 34 with `net._http_response` (additive) before any ALRT-05 arm.
- [ ] A PROD read (read-only, marker query first, counts only), by an agent holding the Supabase MCP, of: the migrating role and `has_table_privilege(<owner>, 'net._http_response', 'SELECT')`; `extversion` of `pg_net` and `current_setting('pg_net.ttl', true)`; and whether rows with `status_code IS NULL`, `timed_out IS TRUE` or a non-empty `error_msg` exist in `net._http_response` (settles A1-A3). The prober's own cron-obs log already prints the TTL, which is a second source.
- [ ] Measure whether `scripts/local-stack/run.sh up` has `net._http_response` (settles the verify-block form, Pitfall 4).
- [ ] Freeze the cross-plan contract (names only): route body `event`, `subjects`; heartbeat `run_failed`, `non_ok_key_tags`; observer `posts`, `episode`, `delivery_checked`, `delivery_failed`, `delivery_unknown`, `delivery_cause`; causes `run_failed`, `key_sync_failed`, `check_unreadable`.

### SQL arm plan for `test_ops_staleness_check.sql`
Keep S1-S3, S6-S13, W1, K1, G1 (re-pointed twins). Redesign S4 (two rows with `run_failed = 1`: one post, cause `run_failed`) and S5 (two plain `error` heartbeats from one flaky key: ZERO posts, the WR-06 scenario, with its neuter twin). New arms, each with a unique-needle twin: D1 pg_net 401 reported and tick still posts; D2 delivered 200 reports clean; D3 NULL-status transport row reported (the NULL-safety twin); D4 no-response row after the grace reported; D5 no-response row inside the 120 s grace not judged (boundary pair with D4); D6 row older than the TTL is `unknown`, not failed; D7 recorded `posts` ids equal the stand-in's recorded ids; D8 renamed `net._http_response` yields `check_unreadable` and the post still goes out; E1 key tag in two heartbeats pages once with `subjects`; E2 next tick with a delivered previous post: zero posts; E3 tag absent from the newest readable heartbeat: one recovered; E4 tag in one heartbeat only: zero; E5 newest heartbeat aborted (empty metadata): episode kept, no recovered; E6 previous episode post failed delivery: re-posts; E7 cohort `run_failed` once then silent then recovered. Update the `ALL N ARMS EXECUTED` roster and every census in Pitfall 5.

## Security Domain

`security_enforcement` is not set to false in `.planning/config.json` (read this session), so this section applies.

### Applicable ASVS Categories

| ASVS Category | Applies | Standard Control |
|---------------|---------|-----------------|
| V2 Authentication | no (no new auth surface) | the route stays behind the SERVICE_KEY middleware (`main.verify_service_key`) |
| V3 Session Management | no | - |
| V4 Access Control | yes | SECURITY DEFINER with pinned `search_path`, owner-alone EXECUTE restated (`REVOKE ALL ... FROM PUBLIC, anon, authenticated, service_role`), catalogue verify, `cron_runs` stays admin-read (RLS) |
| V5 Input Validation | yes | pydantic: `event: Literal[...]`, `subjects` items `^[0-9a-f]{8}$`, bounded length; unknown event is a 422, not a silent outage |
| V6 Cryptography | partial | md5 used only as a non-security truncated pseudonym (`usedforsecurity=False`); no key material handled beyond the existing Vault read |
| V7 Logging | yes | observer rows, pages and prober output carry names, ints and tags only; the destination url is never echoed; never select `headers` or `content` of `net._http_response` (request headers can carry the service key) |
| V8 Data Protection | yes | tags are 8 hex of md5 over a random UUID (not enumerable in practice); no raw key id, label or account number in `metadata`, Sentry tags or the public issue |
| V13 API | yes | the route's body is a frozen contract; additive optional fields only |

### Known Threat Patterns

| Pattern | STRIDE | Standard mitigation |
|---------|--------|---------------------|
| Admin-writable `analytics_service_url` redirecting the service key | Information disclosure | Exact two-origin allow-list re-test kept byte-for-byte in the new body (242) |
| Delivery check reading response `content`/`headers` | Information disclosure | Select five columns only; prober self-test bans `headers` |
| A dead reader silently stops all pages | Denial of service (of the alarm) | `check_unreadable` named cause, prober absence and delivery steps |
| Tag disclosure in a public issue | Information disclosure | md5-8 tags, days and counts only |
| Spoofed `event`/`subjects` | Tampering | route is service-key authenticated; fields validated; pages carry no credential |
| Alert flood from a flapping condition | Denial of service (founder attention) | once-per-episode SQL state, grouped posts, Sentry per-fingerprint throttle |

## Recommended plan split (by topic, write scope by symbol)

| Plan | Scope | Parallel? |
|------|-------|-----------|
| 246-A SQL | fixture 34 `net._http_response`; the migration (ONE function copy), down file, snapshot regeneration; `test_ops_staleness_check.sql` arms and twins; census moves (Pitfall 5); parity test retarget; schedule-nothing census second subject | Authors in parallel with the others; SHIPS LAST and ALONE in the serial lane |
| 246-B Route and heartbeat | `routers/cron.py`: `ProberCadenceAlert`, `_escalate_prober_cadence_gap`, `_CRON_SYNC_HEARTBEAT_METADATA_KEYS`, `_cron_sync_heartbeat_row`; `test_cron_router.py`, `test_prober_cadence_alert.py` | Parallel; ships FIRST (Pitfall 6) |
| 246-C Scrub reader | `mt5_validation_liveness.py` reader symbols; `mt5_session_monitor.py` reader-bound arm; the ALRT-04 pin entries; `test_mt5_validation_liveness.py`, `test_mt5_session_monitor.py`, `test_ops_alert.py` (credit path with row-tag causes) | Parallel; disjoint files from A, B, D |
| 246-D1 Prober cron-obs | `cron-obs.mjs` body judge, ops_staleness step, match-job binding; `run.mjs` kinds/assertions/table/fixtureSql/count; cron-obs fixtures; wiring test pins | Parallel with A, B, C |
| 246-D2 Prober freshness | `freshness.mjs` strategy statement, parser, judge, suppression; `run.mjs` freshness table entry, `fixtureSql` branch, count; freshness fixtures | After D1 (shares `run.mjs` counters: `SELF_TEST_SCENARIOS`, `ARM_FIXTURE_TABLE`, `fixtureSql`) |
| 246-E Records | delete the SIX TODOS entries (the five ids plus the "Match-engine cron health check missing" bullet at `TODOS.md:1831-1833`), fix the F6 id pointer in `test_alert_path_handlers_log_at_error.py`, runbooks (`ops-staleness-go-live.md` causes, `match-engine.md`), CHANGELOG, VERSION | Last; the ship PR changes nothing under `.planning` |

One migration copy: only 246-A carries the function body; B, C and D must not touch `supabase/migrations/**`.

## Assumptions Log

| # | Claim | Section | Risk if Wrong |
|---|-------|---------|---------------|
| A1 | On PROD the migration owner (`postgres`) has SELECT on `net._http_response` | Pattern 1 | The check reads `check_unreadable` on every tick; mitigated by the named cause, the verify-block privilege assertion and Wave 0 |
| A2 | A timed-out or errored pg_net request always leaves a response row (with `status_code` NULL and `error_msg` set), so "no row after grace and inside the TTL" means a stuck or dead worker | Pattern 1 | A legitimately failed request with no row reads as `no_response` (still a failure, correct) or a delivered one reads as `no_response` if rows are pruned early (false failure); settled by the Wave 0 count |
| A3 | PROD `pg_net.ttl` is the documented 6-hour default and the extension version is current | Pattern 1, Pitfall 10 | A TTL under one hour turns every check into `unknown`; the TTL is printed by cron-obs every run |
| A4 | Cold-start lookback of 7200 s (two ceilings of the poll interval) covers the unread window across a redeploy | Pattern 6 | Too short misses a row written just before a slow redeploy; too long re-pages an unrecovered row once |
| A5 | An observer-row failure stays visible to the prober for 11 hours (just over `c_contact_ceiling`) | Pattern 9 | Shorter risks a failure row aging out between prober contacts; longer holds a resolved incident open longer |
| A6 | `reader_failed` threshold of 3 consecutive reads (about 30 min at the 600 s default) is "small" | Pattern 6 | Too low pages on a blip; too high delays a dead-reader page |
| A7 | PROD has non-archived api-key strategies with no strategy-mode series (CONTEXT read 13 with a series; the total was not read) | Pattern 8 | If none exist the `noStrategySeries` leg is dead code; if many, the not-judged guard matters more |
| A8 | The Sentry rule filters on `ops_alert_event` only, so retiring cause `two_consecutive_errors` breaks no rule | Pattern 5 | A cause-keyed rule would go quiet; read from the 245 research of the live rule (2026-11-28), not re-read this session |

## Wave 0 PROD reading (2026-12-01, phase orchestrator, Supabase MCP, read-only, marker query first)

The marker query named PRODUCTION. One read-only statement, counts and settings only:
- `ops_staleness_check` is owned by `postgres`, and `has_table_privilege('postgres', 'net._http_response', 'SELECT')` is **true**. A1 holds.
- `pg_net` extversion **0.20.0**; `current_setting('pg_net.ttl', true)` = **6 hours**. A3 holds.
- `net._http_response` held 9 rows (oldest 05:20Z, consistent with the 6 h TTL). 0 rows had `status_code IS NULL`. **All 9 had a non-NULL `timed_out`**, so on PROD 0.20.0 `timed_out` is populated, and the "always NULL" note from pg_net issue 180 does not describe PROD. The predicate stays NULL-safe anyway (`timed_out IS TRUE`, `status_code IS NULL OR NOT BETWEEN 200 AND 299`).
- A2 (a failed request always leaves a row) **cannot be measured from retention**, because no failed request is in the window. It stays an assumption. Its failure direction is safe: a missing row after the grace and inside the TTL is classed as a failed delivery (`no_response`), never as delivered.

## Open Questions (RESOLVED)

1. **PROD pg_net facts (A1-A3).**
   - Known: docs say `net` grants USAGE to PUBLIC and the table is SELECT-able by `anon`/`authenticated`; timeouts leave a row with NULL `status_code` and an `error_msg`; default TTL is 6 hours. `docs/runbooks/match-engine.md:37` records PROD's job 1 reading Vault as `postgres` and getting a 200 in `net._http_response`.
   - Unclear: the PROD owner of the function, the extension version, the live TTL and whether failed requests always leave a row. No Supabase MCP was available to this agent.
   - Recommendation: Wave 0 read by an agent with the MCP (queries named above), before the migration is authored; the function degrades safely (named cause) if any assumption fails.
   - RESOLVED: Wave 0 PROD reading (2026-12-01, section above) settles A1 and A3; A2 stays an assumption with a safe failure direction.
2. **Verify block against the local-stack lane (Pitfall 4).** Recommendation: measure, then assert unconditionally if `net._http_response` exists there.
   - RESOLVED: plan 09 uses a `to_regclass`-guarded check that emits a NOTICE when the table is absent, rather than asserting unconditionally.
3. **Does `reader_failed` use the durable open-page record?** It is one row per source and keeps the first cause, so a `reader_failed` record would collide with a row page. Recommendation: do not record it; accept that a redeploy mid-episode loses its recovered notice (the counter restarts, and a still-failing read pages again).
   - RESOLVED: plan 02 does not write `reader_failed` to `ops_alert_open`.
4. **Should `never_ran` and `heartbeat_stale` also get once-per-episode bounds and recovered notices?** They are "the sync stopped" conditions and are re-paged hourly by the window today. Recommendation: leave as is (a dead sync is worth a reminder); ALRT-07 is about key and run-failure noise.
   - RESOLVED: CONTEXT "Resolved after research": never_ran and heartbeat_stale keep their current paging.
5. **`partial` with `failed > 0`.** The founder rule says `partial` is healthy. Recommendation: follow the rule literally, record the limit, and surface `failed` in the healthy log line so a human can see it.
   - RESOLVED: CONTEXT: an accepted limit under the founder ruling (plan 03).
6. **A non-archived key-backed strategy with no strategy-mode series.** Recommendation: not paged (counted, with the all-unjudged `measure-fail` guard). If the founder wants "no series while the key has rows" to page, that is a new ruling because it would page drafts.
   - RESOLVED: CONTEXT: counted, not paged, with the all-unjudged measure-fail (plan 08).
7. **Recovered wording for a deactivated key (Pitfall 9).** Recommendation: the recovered detail says "cleared from the non-ok set", never "healthy".
   - RESOLVED: CONTEXT: "cleared" wording (plan 07).
8. **Founder email carries counts only for key tags** (tags travel as Sentry tags because `scrub_alert_detail` mangles digit runs). Recommendation: accept, since Sentry is the live channel (D-15).
   - RESOLVED: tags travel as Sentry tags (plan 01).

## Environment Availability

| Dependency | Required by | Available | Version | Fallback |
|------------|------------|-----------|---------|----------|
| Node | prober self-test, mutation runner, vitest | yes | 25.8.1 | - |
| PostgreSQL server binaries + pg_cron (pg-lane) | SQL gate and twins | yes | PostgreSQL 16 (`/opt/homebrew/opt/postgresql@16/bin`); `lane-probe: pg_cron AVAILABLE` | - |
| Python / pytest / mypy | analytics plans | yes | 3.14.3 / 9.0.2 / 2.0.0 locally; CI is 3.12 | build the CI venv (`make rebuild-venv`) when a 3.12-only behaviour matters (AST pin, `asyncio.TimeoutError`) |
| `gh` | open-PR migration check, ship | yes | used this session (6 open PRs, none carrying a migration) | - |
| Docker (local-stack lane for the verify-block measurement) | Wave 0 item | present | not started | measure on CI's lane instead; clean up and stop the stack after any use (memory rule) |
| Supabase MCP (PROD read-only, TEST) | Wave 0 PROD read, post-apply read | not available to this agent | - | main session or a phase agent holding the MCP runs the named read; never the CLI from this checkout |

**Missing with no fallback:** none blocks planning. **Missing with fallback:** the PROD read (Wave 0).

## Sources

### Primary (HIGH confidence)
- This worktree at the phase worktree (origin/main `90f5c9ceb` plus one docs commit): every file and line cited above, opened or grepped this session; commands run: `scripts/prod-prober/run.mjs --self-test` (109/109), `scripts/mutation-runner/run.mjs --file supabase/tests/test_ops_staleness_check.sql` (16/16/0, 45 s), `scripts/sql-body-normalize.mjs --diff-bodies` (MATCH), `scripts/pg-lane/run.sh --print-pgbin`, `pytest tests/test_alert_path_handlers_log_at_error.py` (19 passed).
- `.planning/phases/245-alertpage-*` CONTEXT, `245-03-SUMMARY.md` hand-off, `245-VERIFICATION.md`, `245-REVIEW.md` (Phase 246 boundaries and limits).

### Secondary (MEDIUM confidence)
- [pg_net: Async Networking (Supabase docs)](https://supabase.com/docs/guides/database/extensions/pg_net): columns of `net._http_response`, 6-hour retention, `net` schema grants.
- [pg_net API docs](https://supabase.github.io/pg_net/api/): "HTTP requests are not started until the transaction is committed"; `net.http_post` returns a bigint request id.
- [Webhook debugging guide (Supabase)](https://supabase.com/docs/guides/troubleshooting/webhook-debugging-guide-M8sk47) and [pg_net issue 180](https://github.com/supabase/pg_net/issues/180): timeout rows with NULL `status_code`; `timed_out` always NULL on 0.14.0.
- [Database roles can read request headers queued by pg_net (Supabase KB)](https://supabase.com/kb/troubleshooting/database-roles-can-read-request-headers-queued-by-pg_net): why `headers` is never selected.

### Tertiary (LOW confidence)
- None used as authority. The PROD behaviours in A1-A3 are explicitly assumed.

## Metadata

**Confidence breakdown:**
- Standard stack: HIGH, nothing is added; every tool ran this session.
- Architecture: MEDIUM-HIGH, the SQL episode machine and the cause-suffix N3 fix are new designs derived from read code; both need their gate arms to prove them.
- Pitfalls: HIGH for the in-repo ones (each was read), MEDIUM for pg_net runtime behaviour.

**Research date:** 2026-12-01
**Valid until:** 2026-12-15 for in-repo line numbers (the repo moves daily: re-run `grep -alE` for the function and re-measure the VAC-04 hash and the mutation floors by symbol at plan time); pg_net facts 30 days.
