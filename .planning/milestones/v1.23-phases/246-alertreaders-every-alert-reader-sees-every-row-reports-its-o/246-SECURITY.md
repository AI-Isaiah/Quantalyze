---
phase: 246
slug: alertreaders-every-alert-reader-sees-every-row-reports-its-o
status: secured
threats_total: 34
threats_closed: 34
threats_open: 0
threats_open_non_blocking: 0
asvs_level: 2
block_on: high
audited_at_sha: d8ade055e
audited_on: 2026-12-05
---

# Phase 246 ALERTREADERS - Security Verification

Verification of every `<threat_model>` mitigation in plans 246-01 to 246-11 against the merged
code (merge commit `d96d15669`, re-dump `d8ade055e`). Read-only audit: no TEST or PROD access, no Docker.
`asvs_level` and `block_on` were not supplied; defaults L2 and `high` were applied. Only an open
threat of severity high or critical counts toward `threats_open`.

## Verdict

SECURED. 34 of 34 threat ids are CLOSED (T-246-33 closed 2026-12-05 on the orchestrator's scan, below). Original audit text: 33 of 34 were CLOSED. The one open item is
T-246-33 (medium): it governs `246-11-SUMMARY.md`, which does not exist yet, so its mitigation cannot
be verified. It closes on a clean scan of that file when the orchestrator writes it (see Open items).
Nothing here blocks the ship.

## Threat register

Paths are repo-relative. `MIG` = `supabase/migrations/20261202160000_ops_staleness_delivery_and_episodes.sql`.

| Threat ID | Category | Severity | Disposition | Status | Evidence |
|-----------|----------|----------|-------------|--------|----------|
| T-246-01 | Tampering (alert integrity) | medium | mitigate | CLOSED | `analytics-service/routers/cron.py:3033` `event: Literal["outage","recovered"]`; `Literal` is imported at `:9`. Pinned by `tests/test_prober_cadence_alert.py:491` (`test_an_unknown_event_is_4xx_and_pages_nothing`). The route sits behind the global `X-Service-Key` middleware (`analytics-service/main.py` `verify_service_key`, `include_router(cron.router)` at `:647`). |
| T-246-02 | Information disclosure | medium | mitigate | CLOSED | `cron.py:2067-2091` `_non_ok_key_tags` hashes the key id with md5 and keeps the first 8 hex characters, sorted and capped at `_NON_OK_KEY_TAGS_CAP`=20. `subjects` is `StringConstraints(pattern=^[0-9a-f]{8}$)` with `max_length=20` (`:3037-3043`), so a raw id cannot ride in on the field. Tags go to a Sentry tag only and `detail` carries a count (`:3096-3131`). Pins: `test_cron_router.py:8730`, `test_prober_cadence_alert.py:507` and `:529`. |
| T-246-03 | DoS (founder attention) | low | mitigate | CLOSED | `cron.py:3096` a `recovered` event logs at `logger.info`, an outage at `logger.error`. The once-per-episode bound is in SQL (T-246-20). |
| T-246-04 | DoS (of the alarm) | high | mitigate | CLOSED | `analytics-service/services/mt5_validation_liveness.py`: every handler in the file logs at ERROR (no `logger.warning` remains in the file), `_READER_FAILED_THRESHOLD`=3 (`:312`), page `reader_failed` at the threshold (`:634-672`). The counter is fed from the reader (`_counted_scrub_read`, `:723-741`) and from the monitor's timeout arm (`services/mt5_session_monitor.py:408-423`, ERROR plus `await note_scrub_reader_failure()`). The ALRT-04 pin covers the whole file (`tests/test_alert_path_handlers_log_at_error.py:441-476`, `module_wide=False` with an allow-list of non-paging handlers). The same commit also moved `mt5_terminal_scrub.py` `record_mt5_terminal_scrub` from warning to error. |
| T-246-05 | DoS (monitor loop) | high | mitigate | CLOSED | `note_scrub_reader_failure` (`:634`) and `_note_scrub_reader_success` (`:675`) each wrap their whole body in `except Exception` with a guarded ERROR log and a `BaseException` fallback that wraps no `await` (IN-06 shape). `read_unscrubbed_validation_terminal` (`:780-852`) has the same shape. The ALRT-04 pin runs over the file. |
| T-246-06 | Repudiation (episode with no end) | medium | mitigate | CLOSED | `_note_scrub_reader_success` (`:675-720`) sends one `recovered_from_reader_failed` notice on the first good read and credits it only on delivery. The redeploy limit is documented in the `read_unscrubbed_validation_terminal` docstring (`:793-812`, process-local state). |
| T-246-07 | Information disclosure | medium | mitigate | CLOSED | `scripts/prod-prober/arms/cron-obs.mjs:409-424` `bodyStatus` returns only a token that passes `STATUS_TOKEN=/^[a-z_]{1,40}$/`, or null. `cron-body-failed` and `cron-body-unreadable` (`:656-678`) print that token only, never the body. Scenarios (b) and (c) assert no `{` or `<` in the detail (`246-03-SUMMARY`; fixtures `body-failed.json` and `body-unreadable.json` exist). See Observation 1 for the older, unchanged `cron-non-2xx` print. |
| T-246-08 | DoS (unreadable body read as healthy) | high | mitigate | CLOSED | `cron-obs.mjs:667` `status === null \|\| !MATCH_BODY_HEALTHY.has(status)` becomes `cron-body-unreadable`. `bodyStatus` falls back to a regex anchored on the first key for a head cut mid-body, and a non-string or non-token status returns null (`:409-424`). `MATCH_BODY_HEALTHY` and `MATCH_BODY_FAILING` are closed sets (`:379-396`). |
| T-246-09 | Tampering (hollowed match job) | medium | mitigate | CLOSED | `cron-obs.mjs:197-198` `MATCH_ENGINE_JOB`, `MATCH_ENGINE_FUNCTION`. `src/__tests__/prod-prober-wiring.test.ts:3296-3312` binds the job to an active manifest entry (`scripts/prod-prober/cron-manifest.json:89-95`) and asserts a `_x` mutant is rejected (calibration). |
| T-246-10 | Information disclosure (delivery read) | high | mitigate | CLOSED | `MIG:333-334` reads `SELECT n.id, n.status_code, n.timed_out, n.error_msg, n.created FROM net._http_response n`. No `headers` or `content` column is selected anywhere in the executable body. The verify block asserts that exactly those five columns exist (`:904-913`). The pre-existing `content` read in `cron-obs.mjs` is the prober's own SELECT and is capped at 200 characters in SQL. migration-reviewer and rls-policy-auditor clean per the coordinator and the CHANGELOG. |
| T-246-11 | DoS of the alarm (a check that raises) | high | mitigate | CLOSED | Every `RAISE EXCEPTION` in the body sits before the first `net.http_post` (`MIG:629-651` against posts from `:666`). No `RAISE` follows a post. The one narrow handler at `:354` names insufficient_privilege, undefined_table, invalid_schema_name, undefined_column, invalid_text_representation and datatype_mismatch and writes `check_unreadable` (`:355`). The TTL cast is guarded for `data_exception` (`:300-304`), as are the two episode-gap casts (`:490-494`, `:560-566`). The id cast is guarded by `~ '^[0-9]{1,18}$'` (`:321`). Arms D8 and D10 exist (`test_ops_staleness_check.sql:1454`, `:1521`). |
| T-246-12 | Repudiation (queued read as delivered) | high | mitigate | CLOSED | NULL-safe CASE (`MIG:324-331`): `timed_out IS NOT TRUE`, `error_msg IS NULL`, a NULL status falls to `transport_error`. Grace leg `pending` (`:325`), TTL leg `unknown` (`:326`), `no_response` (`:327`). The ids are recorded per tick (`:598`, `:809`). Arms D1 to D9 exist. |
| T-246-13 | Elevation of privilege (re-based SECURITY DEFINER) | high | mitigate | CLOSED | `MIG:151-153` `SECURITY DEFINER SET search_path = public, pg_catalog`. `:816` `REVOKE ALL ... FROM PUBLIC, anon, authenticated, service_role`. The verify block asserts a single overload, no arguments, a by-value search_path, owner-alone EXECUTE through `aclexplode`, and both origins in the comment-stripped body (`:845-896`). The allow-list line (`:252`) and the refusal RAISE text (`:651`) are byte-equal to `20261127130000_cron_destinations_exact.sql:534` and `:669`. Arm G1 (`:2584`) and arms S10, S13 and W1 are still in the sentinel list. |
| T-246-14 | Repudiation (newest-only read) | high | mitigate | CLOSED | `mt5_validation_liveness.py:454-515` `_read_scrub_rows`: a cursor on `(completed_at, id)`, `_SCRUB_BATCH_LIMIT`=10, ordered ascending when warm, and the cold start reads the tail after the newest `scrubbed` row inside `_COLD_LOOKBACK_S`. Tests at `test_mt5_validation_liveness.py:893` and `:983`. |
| T-246-15 | DoS of the alarm (second same-cause page swallowed) | high | mitigate | CLOSED | `_row_cause` (`:428-441`) puts the row identity in the cause, a new window key, credit key and Sentry fingerprint. Test at `test_mt5_validation_liveness.py:828`. Also see the `_OUTAGE_REPEAT_HORIZON_S` note in the Unregistered section. |
| T-246-16 | Information disclosure (row identity in the cause) | low | mitigate | CLOSED | `:440` md5, first 8 hex characters of the identity, never the raw id. The detail still passes `ops_alert.scrub_alert_detail` (`:425`). |
| T-246-17 | DoS of the alarm (staleness check dead) | high | mitigate | CLOSED | `cron-obs.mjs:329-338` and `:787-832` read the alarm's own observer rows over `public.cron_runs`. `cron-ops-staleness-absent` fires below `OPS_STALENESS_MIN_RUNS`=2, and `cron-ops-staleness-delivery-failed` fires on delivery causes or `check_unreadable`. An unperformed or unparseable read is `measure-fail`, never zero (`:789-808`). The fixtures `ops-staleness-absent.json` and `ops-staleness-delivery-failed.json` exist. |
| T-246-18 | Information disclosure (observer statement) | low | mitigate | CLOSED | `OPS_STALENESS_SQL` (`cron-obs.mjs:329-337`) returns three counts; `metadata` is touched only as `c.metadata->>'delivery_cause'` inside FILTER. A wiring assertion (`WHOLE_METADATA_RE`, `prod-prober-wiring.test.ts:3366-3368`) rejects a whole-metadata select. |
| T-246-19 | Tampering (renamed job or cron_name) | medium | mitigate | CLOSED | `cron-obs.mjs:301-302`. `prod-prober-wiring.test.ts:3338-3364` binds `OPS_STALENESS_JOB` to the manifest (`cron-manifest.json:99-105`) and to the function snapshot's observer `cron_name`, with `_x` mutants as calibration. |
| T-246-20 | DoS (hourly re-page of one key) | medium | mitigate | CLOSED | `MIG:474-479` cohort post only on open or on a classified-failed prior post. `:521-524` key post only for new tags or failed-subject tags. `:502` the key level is frozen while the cohort episode holds. `:543-545` one grouped recovered post. State is carried in the observer row's `metadata.episode` (`:603-608`). Arms E1 to E12 exist. |
| T-246-21 | DoS of the alarm (episode marked paged on a lost request) | high | mitigate | CLOSED | `MIG:469-470` and `:479` re-post the cohort episode when the previous `cohort_outage` post was classified failed. `:512-524` re-post the tags whose previous `key_outage` post failed. It depends on the delivery classification from `:333-346`. Arms E8 and E9 exist. |
| T-246-22 | Repudiation (absent field read as recovered) | medium | mitigate | CLOSED | `MIG:440-442` `hb_failed` and `hb_ok` are TRUE only on an explicit `run_failed` of 1 or 0, and an absent field reads FALSE (no information). `:474` opening needs both rows `failed`. `:476` clearing needs an explicit `hb_ok`. `:531-535` a key clears only when the newest row has the tags field and `run_failed = 0`. Arms E7 and E12 exist. |
| T-246-23 | Information disclosure (key identity in row and post) | low | mitigate | CLOSED | `MIG:285-289` and `:443-449` admit a tag only if it matches `^[0-9a-f]{8}$`, at most 20; no id is selected anywhere. The writer produces the tags (`cron.py:2067-2091`). The route re-validates them (`:3039`). |
| T-246-24 | Information disclosure (strategy subjects) | medium | mitigate | CLOSED | `freshness.mjs:182-204` `FRESHNESS_STRATEGIES_SQL` selects `left(md5(...),8)` tags, `to_char` days and a count, and no raw id. `parseFreshnessStrategyRows` (`:433-466`) returns static error text naming an ordinal and a column only. Defect detail carries days, the gap, the bound and the key tag (`:475-520`). |
| T-246-25 | DoS (one fault paged twice) | low | mitigate | CLOSED | `freshness.mjs:497-501` a strategy whose key tag is in the same run's `staleKeyTags` is counted as `suppressedByKey` and not paged. |
| T-246-26 | Repudiation (silent green on empty or unjudged scope) | medium | mitigate | CLOSED | `freshness.mjs:649-722` measure-fails on a failed read, a parse error, zero rows, scope mismatch and `judged === 0`. `run()` (`:715-718`) always runs the strategy step after the key pass, including after its early returns. |
| T-246-27 | Tampering (VAC-04 pragma masks drift) | medium | mitigate | CLOSED | `MIG:133` `prod-body-ack: 5f9da146...`. Reproduced here: `sql-body-normalize.mjs --diff-bodies` of the pre-merge snapshot against the pre-merge baseline reads `MATCH 5f9da146...` on both sides, and the new snapshot against that baseline reads `DRIFT live=5f9da146...`. The pragma is the baseline's own hash. After the PROD apply, the re-dumped baseline reads `MATCH 16da2e82...` against the committed snapshot. |
| T-246-28 | DoS (deploy blocked by the verify block on shared TEST) | medium | mitigate | CLOSED | `MIG:904-920` the check is catalogue only (`pg_attribute`, `has_table_privilege`) and guarded by `to_regclass('net._http_response')`, with a NOTICE where the table is absent. It reads no row. `supabase-migrate.yml` is not in the merge diff. The VERIFICATION record says both applies succeeded for the merge SHA. |
| T-246-29 | Repudiation (broken rollback) | low | mitigate | CLOSED | `supabase/migrations/down/20261202160000-rollback.sql`: a catalogue-only precondition refuses where `c_inflight_grace` is absent (`:46-56`) and a postcondition aborts the whole rollback unless the old body is in force. The restored function text is byte-equal to the fourth body in `20261127130000_cron_destinations_exact.sql` (verified by diff, 223 of 223 lines), and the owner-alone REVOKE is restated (`:281`). The "lane-proven" claim itself was not re-run, since there is no Docker here. |
| T-246-30 | Tampering (silent weakening) | medium | mitigate | CLOSED | `scripts/mutation-floors.mjs` `ARMS_FLOOR` 1145 to 1167 with a dated MEASURED comment (`:3619`). The gate carries 38 arms, and its sentinel and the `ci.yml` table row agree on 38. |
| T-246-31 | Repudiation (sentinel disagrees with gate) | low | mitigate | CLOSED | The `ALL 38 ARMS EXECUTED (...)` sentinel in `supabase/tests/test_ops_staleness_check.sql` lists all 38 ids, and `ci.yml:4006` carries 38 for this file. |
| T-246-32 | Tampering (write to the wrong database) | high | mitigate | CLOSED | Structural half: the merge diff touches no workflow that writes to a database (`supabase-migrate.yml` is untouched), so apply still goes through its existing marker-guarded `apply-test` and `apply` path. Agent half: a read-only procedure that leaves no code artifact. VERIFICATION records "the PROD marker named PRODUCTION", and the reads were made by the orchestrator. This audit could not re-query it (no PROD access by design). |
| T-246-33 | Information disclosure (PROD values in the SUMMARY) | medium | mitigate | CLOSED (2026-12-05) | Closed by the orchestrator's scan of `246-11-SUMMARY.md` once written: no URL, email, home path, UUID or project ref; only key names, counts, cause names, hashes and run ids. Audit-time note: the file did not exist yet, so the key-names-counts-hashes-only rule cannot be checked against it. The records that do exist (`246-VERIFICATION.md` and the other summaries) are clean: a grep for home paths, email-shaped strings and the linked project ref returned nothing. |
| T-246-34 | Repudiation (apply claimed but not landed) | medium | mitigate | CLOSED | `d8ade055e` is the bot re-dump "after the PROD apply of d96d1566". Reproduced here: the committed snapshot against the current baseline reads `MATCH ops_staleness_check 16da2e82...`, so the live PROD body (baseline source) equals the repo snapshot. VERIFICATION records the apply runs, the marker, the live body constants, `pg_net.ttl` and Railway's sha. |
| T-246-SC | Tampering (supply chain, all 11 plans) | low | accept | CLOSED | See the accepted risks log. The merge diff changes `package.json` by the version line only and touches no lockfile or `requirements*.txt`. |

## Accepted risks log

| ID | Risk | Rationale |
|----|------|-----------|
| T-246-SC | No package is installed or changed by Phase 246 | RESEARCH Package Legitimacy Audit: not applicable. Re-checked at `d96d15669`: the only `package.json` hunk is `version` 0.133.136.0 to 0.133.137.0. |

Documented functional limits that are not security threats and are already recorded in code and
VERIFICATION: scrub reader state is process-local, so a redeploy may re-page the unrecovered tail once;
`partial` with `failed > 0` is healthy under the founder ruling; keys beyond 20 per heartbeat are not
paged individually (the cohort level covers a whole-run failure); `prod_prober_cadence_check`'s own
posts are still read by nobody.

## Unregistered flags

Every SUMMARY `## Threat Flags` section reads "None". Three items of attack-surface-adjacent behaviour
appear in the merged code with no threat id. Each is informational and none is a blocker.

1. **503 on `/api/prober-cadence-alert`** (`cron.py:3178`, review WR-03). A page no channel took now
   answers 503 with a static detail, `"page not delivered"`. It leaks nothing. It is what turns a lost page into
   `non_2xx` for T-246-12 and T-246-21, so it supports a registered mitigation.
2. **`_OUTAGE_REPEAT_HORIZON_S` in `analytics-service/services/ops_alert.py`** (review R2-M1). The
   same-outage repeat suppression window grows from 3600 s to 3720 s. This slightly lengthens alarm
   suppression (an alarm-DoS direction), but it is bounded, documented, and applies to outage repeats
   only. Recovered notices keep 3600 s.
3. **`scripts/pg-lane/fixtures/34-fixture-pg-net-stand-in.sql`** is a lane-only stand-in table and carries no production data.

## Observations (not counted)

1. **Pre-existing public-issue leak class, unchanged by this phase.** In `cron-obs.mjs` the older defect kinds
   still print remote text: `cron-non-2xx` appends `Body (first 200 chars): ${r.contentHead}` and
   `cron-transport-error` appends `error_msg: ${r.errorMsg}`. Both come from Phase 164.1 (`42868a9b4`, still
   present at the parent of the merge) and neither line is in the Phase 246 diff. T-246-07 covers only the new body
   defects, which are clean. The older lines are the same class the 246 plans guard against (a response body
   or transport text going to a public issue). If a policy of "tags, days and counts only" is meant to hold for every
   kind, route that as its own item. The non-2xx body is capped at 200 characters and comes from the analytics
   service's own error responses, so the exposure is low.
2. **`net._http_response` privileges.** Per the coordinator, anon and authenticated hold SELECT on it on PROD, but
   PostgREST exposes only `public` and `graphql_public`. This phase adds no grant, and the new SECURITY DEFINER
   read selects five columns and never `headers` or `content`. Not this phase's grant, so not a threat here.
3. **`search_path = public, pg_catalog`** (public first) is the pre-existing 242 pin, restated verbatim; the verify block now
   asserts it by value. Out of scope for a re-base, but a candidate for a future hardening pass.

## Open items

| Item | Severity | Blocking | Action |
|------|----------|----------|--------|
| T-246-33 (CLOSED 2026-12-05 on a clean scan) | medium | no | When the orchestrator writes the plan 11 SUMMARY, scan it for any id, label, account number, URL or response body before commit. Only key names, counts, cause names, hashes and run ids are allowed, and the function text stays in scratch. The item closes on a clean scan. |

**threats_open: 0**
