# Phase 246: ALERTREADERS — every alert reader sees every row, reports its own delivery failure and pages per account - Context

**Gathered:** 2026-12-01
**Status:** Ready for planning

<domain>
## Phase Boundary

Every alert reader sees every row and reports its own failures (ROADMAP Phase 246, requirements ALRT-05..08):
- **Delivery (ALRT-05).** `ops_staleness_check()` reads its own delivery outcome from `net._http_response` and reports a failed delivery. A queued pg_net request is never taken as delivered.
- **Scrub reader (ALRT-06).** `analytics-service/services/mt5_validation_liveness.py` reads every `mt5_terminal_scrub` row since its last tick, not the newest one. A second same-cause failure within an hour is paged, not marked paged and dropped by `ops_alert._admit_through_window`.
- **Paging level (ALRT-07).** One key failing two syncs in a row does not page every hour. Paging happens at account or cohort level, followed by one recovered notice.
- **Match-engine cron (ALRT-08).** A failed match-engine cron run produces a readable signal outside the cron, and the check sits in the prober cadence, so its absence pages.
- **Strategy freshness (`[233-STRATEGY-FRESHNESS-UNWATCHED]`).** Owned by this phase (founder decision 2026-11-28, "Own it in v1.23 (Recommended)"). Closed by a strategy-mode freshness comparison with a founder-ruled rule, or by the founder ruling the gap accepted. The TODOS entry is deleted in the ship PR.

It closes and deletes these TODOS.md entries in the ship PR: `164.6.8-F5-READER-DELIVERY-UNOBSERVED`, `164.6.8-F6-SCRUB-READER-NEWEST-ONLY`, `164.6.8-N3-SCRUB-SECOND-FAILURE-SUPPRESSED`, `164.6.8-WR06-CRON-SYNC-ERRORS-PAGE-ON-PER-KEY-FAULTS`, `[233-STRATEGY-FRESHNESS-UNWATCHED]`. Any pointer to these ids in CLAUDE.md, runbooks, tests or code comments is fixed in the same PR.

Depends on Phase 242 (merged, v0.133.104.0). `ops_staleness_check()` re-bases on the body in `supabase/migrations/20261127130000_cron_destinations_exact.sql`, which is the latest definition at origin/main 90f5c9ceb. Re-measure that with `grep -alE` over `supabase/migrations` before writing the migration. Only one open PR may carry a full copy of the function. Phase 245 ALERTPAGE (merged, v0.133.122.0) already changed `ops_alert.py` (Sentry credit, episodes). This phase edits `_admit_through_window` and the scrub reader on top of that.

PROOF-01 (SC-5): each gate goes RED on a neutered copy with its named arm first, is restored from a byte backup (`cp` back, `cmp`) and goes GREEN, recorded verbatim in the plan SUMMARY. New SQL arms carry `RED-UNDER` twins. The migration passes migration-reviewer and rls-policy-auditor with no MEDIUM+ finding, in the one serial migration lane.

</domain>

<decisions>
## Implementation Decisions

### Founder rulings (2026-12-01, relayed by the main session; recorded verbatim)
- **Match-engine "processes nothing" (ALRT-08): "Only real failures (Recommended)".** A tick fails on non-2xx, timeout, no response, or a 200 whose status is total_failure, degraded, kill_switch_unavailable or empty_universe. disabled and no_allocators are not failures. ok/partial with processed:0 is healthy. — **Reversibility:** costly — it sets what the prober pages on, and a looser rule would page every hour on PROD today
- **Strategy-mode freshness (`[233-STRATEGY-FRESHNESS-UNWATCHED]`): "Trails its key >2d (Recommended)".** A non-archived strategy with an api key pages freshness-stale (strategy tag) when its newest strategy-mode day trails its key's newest key-mode day by more than FRESHNESS_BOUND_DAYS (2). It goes in the same prober freshness arm, and nothing pages twice. — **Reversibility:** costly — it is the founder-ruled rule that closes the TODOS entry

### Decided autonomously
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

### Resolved after research (2026-12-01, phase agent; all reversible)
- [Delivery] No RAISE on a failed delivery. pg_net sends at COMMIT, so a RAISE would discard the tick's own alerts and its observer row. The failure is a named `delivery_cause` on the observer row, and a check that cannot read is `check_unreadable`. This refines the TODOS fix text ("RAISE on non-2xx"), with RESEARCH Pattern 1 as the evidence.
- [Delivery] PROD Wave 0 reading: owner postgres can SELECT `net._http_response`, pg_net 0.20.0, ttl 6 hours, `timed_out` populated on PROD (RESEARCH § Wave 0 PROD reading).
- [Scrub reader] N3 is fixed in the cause string (row-identity tag `<kind>:<md5-8 of row id>`), not by a window bypass. Phase 245's per-fingerprint Sentry credit would otherwise swallow row B. No `ops_alert.py` edit is needed.
- [Paging level] An episode counts as paged only if the previous tick's request for it was delivered or still pending; otherwise it re-posts (RESEARCH transition table). never_ran and heartbeat_stale keep their current paging (no once-per-episode bound added). The account-level notice for a key that stops being non-ok says "cleared", because a deactivated key also leaves the set. Ship order: the Python route plan merges before the migration, because an old route pages a recovered notice as an outage.
- [Match-engine cron] `partial` with failed>0 is healthy under the founder ruling. This is an accepted limit, recorded in the arm header. An unknown or unreadable body status is a defect.
- [Strategy freshness] "Nothing pages twice" means a strategy is not paged when its key raised `freshness-stale` in the same run's key pass. A strategy with no series on either side is counted, not paged. If nothing in scope is judged, a measure-fail is raised.
- [TODOS] Six entries close: the five named above plus the id-less bullet "Match-engine cron health check missing" (owned by 246, ALRT-08; REQUIREMENTS cites it as L2255). `167.1.2.2.2-CRONOBS-SCOPE` stays open.
- [Migration] The new migration filename must not end `_ops_staleness_check.sql`, because two tests assert exactly one such file.
- [UI gate] The plan-phase UI gate matched the token "page" in "Paging level". This phase has no UI, so planning proceeds without a UI-SPEC (the --skip-ui path).
- [Schema push] The schema-gate's push task in this repo is the merge-triggered `supabase-migrate.yml` apply (TEST, then PROD) plus a post-apply PROD read. `supabase db push` is never run from a checkout, which is linked to PROD.
- [Paging level] REFINE-GROUPED (planner refinement 2026-12-01, reversible): at most one recovered post per tick, and the cohort recovered post carries the cleared key tags (the ops_alert window admits one recovery per source per window, so a second would be dropped while reading delivered).
- [Ship] PR-1 (Python and prober plans) deletes the F6, N3, [233-STRATEGY-FRESHNESS-UNWATCHED] and id-less match-engine entries; PR-2 (the migration) deletes F5 and WR06.

### Review-round decisions (2026-12-01/02, phase agent; reversible)
- [Paging level] CR-01 fixed the broad way: a heartbeat whose only fault is a tick-wide `*_error` field (strategy cursor or high-water lookup, trades_fetched_at stamp) sets `run_failed`, so it pages at cohort level and freezes per-key paging while it holds. Chosen over per-key tags because those fields are tick-wide, not per key (review R2-L2).
- [Route] An undelivered page answers 503 for outage and recovered alike (WR-03), so the SQL delivery read and the prober see it; the SQL never re-posts a recovered notice, so there is no storm.
- [Scrub reader] The reader_failed recovered notice is dropped when a row recovery went out this tick or a row outage is still open (WR-04), so one recovery per source per window is never spent on the alerter's own notice.

- [Paging cadence] R2-M1 fix: a repeat of the same outage is held until the Sentry credit horizon (rule interval plus margin, 3720 s), so a sustained outage re-pages about every second hourly tick instead of producing a false 503 every other hour; recovered notices keep the 3600 s window (still within D-05 "re-alert at most once an hour per cause").

### Claude's Discretion
- Plan split by topic: the S5 SQL migration (delivery + paging level, one function copy), the Python scrub reader + window, the route's recovered event + heartbeat tags, the prober arms (cron-obs body status, freshness strategy mode, ops_staleness_check observer and cadence). Write scopes are listed by symbol where files are shared.
- The migration ships alone in the serial migration lane, and a baseline re-dump follows its PROD apply (pre-authorized).

</decisions>

<code_context>
## Existing Code Insights

### Reusable Assets
- `ops_staleness_check()`: latest body in `supabase/migrations/20261127130000_cron_destinations_exact.sql` (the fourth body in its pinned order). It writes one observer row (`cron_runs`, cron_name `ops_staleness_check`) before any post, posts `/api/prober-cadence-alert` per stale arm, and discards the `net.http_post` request id (`v_req`).
- `scripts/prod-prober/arms/cron-obs.mjs`: `CRON_OBS_SQL` joins `match_engine_cron` runs to `net._http_response` by a 90 s time window, reads the `pg_net.ttl` clamp, defect kinds `cron-no-observation`, `cron-transport-error`, `cron-non-2xx`. It never reads `cron.job_run_details.status` (the self-test rejects the token).
- `scripts/prod-prober/arms/freshness.mjs`: key-mode rule, `FRESHNESS_BOUND_DAYS = 2`, md5 tag subjects, per-venue measure-fail.
- `analytics-service/routers/match.py` `cron_recompute`: statuses `ok`, `partial`, `degraded`, `total_failure`, plus early returns `disabled`/`kill_switch_unavailable` (kill switch), `no_allocators`, `empty_universe`. `RECOMPUTE_MIN_AGE_HOURS = 12`.
- `analytics-service/routers/cron.py`: `_cron_sync_heartbeat_row` (error text `cron_sync aborted before a summary: …` or `cron_sync reported problems: …`, metadata counters only), `ProberCadenceAlert`, `_CRON_NAME_TO_ALERT_SOURCE`, `_escalate_prober_cadence_gap` (always `event="outage"`).
- `analytics-service/services/mt5_validation_liveness.py`: `_read_newest_scrub_row` (`limit(1)`), `_advance_scrub_state`, `_scrub_restart_recovery`, `_close_after_recovered`, `read_unscrubbed_validation_terminal`, `_ScrubReaderState`.
- `analytics-service/services/ops_alert.py`: `_admit_through_window(source, key, now)`, window keyed by (source, cause, event), `OPS_ALERT_WINDOW_S`.
- `supabase/tests/test_ops_staleness_check.sql`: arms S1..S13, W1, 36 `RED-UNDER` lines whose edit twins name `20261127130000_cron_destinations_exact.sql` with an `nth` selector.

### Established Patterns
- pg_net is asynchronous: a request id is not a delivery. `cron.job_run_details.status` is never evidence (repo rule; cron-obs header).
- SQL readers write their observer row before any outbound call. Nothing swallows a post failure.
- Forward migrations only. Every re-based body is the latest definition, byte for byte, apart from the delta. The destination allow-list (`c_allowed_origins`, equality) and the four-character blank-key trim stay as 242 left them.
- Prober output is copied into a public GitHub issue: no ids, values or amounts, only tags, days and counts.
- Never-raise Python alert path: one `except Exception` with an argument-free nested try.

### Integration Points
- `ops_staleness_check` runs hourly at :40 (`jobid 44` in the manifest). `cron-sync-trades` runs daily at 00:10, so "two consecutive heartbeats" is two days.
- `prod_prober_cadence_check` pages when the prober's own `cron_runs` contact is older than 10h25m.
- `src/lib/ops-alert-contract.ts` parity with the Python source/event sets: check whether a new cause or event needs it.

</code_context>

<specifics>
## Specific Ideas

Each TODOS.md entry above carries a failure scenario and a fix. The plans follow those fixes unless research disproves one, and the tests drive each failure scenario as written. ALRT-05's test drives a pg_net 401 (SC-1).

PROD readings taken during discuss (2026-12-01, marker query first, read-only, MCP):
- Every match-engine tick in pg_net retention answered 200 with `processed:0`, alternating `{"status":"partial","skipped":10}` and `{"status":"ok","skipped":6}`, `failed:0`.
- For all 13 non-archived api-key strategies with a strategy-mode series, the newest strategy-mode day equals the same key's newest key-mode day (gaps 1 to 53 days, matched pair by pair).
- `ops_staleness_check` wrote 24 observer rows in 24 h, none `error`. `cron_sync`'s last heartbeat was 00:10Z, `ok`.

</specifics>

<deferred>
## Deferred Ideas

- Outside scope, reported to main, and main handles it separately (2026-12-01): the prober contacted PROD only twice in the 24 h before 2026-12-01 10:20Z, and `prod_prober_cadence_check` paged 6 times in that window. This phase leaves it alone.
- `PROBER-ALERT-DELIVERY-UNVERIFIED-01` (prod_prober_cadence_check's own delivery) is cited as F5's sibling, but TODOS.md has no entry under that id (measured 2026-12-01: its only hit is inside the F5 entry). It is not in this phase's requirements. The F5 entry's pointer to it goes away when F5 is deleted.

</deferred>
</content>
