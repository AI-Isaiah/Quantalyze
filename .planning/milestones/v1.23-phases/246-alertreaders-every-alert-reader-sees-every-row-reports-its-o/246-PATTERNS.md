# Phase 246: ALERTREADERS - Pattern Map

**Mapped:** 2026-12-01
**Files analyzed:** 27 new or modified files (one new migration, one new down file, plus edits listed below)
**Analogs found:** 25 / 27 (two partial: the narrow `check_unreadable` handler and the UPDATE-own-observer-row step have no migration analog)
**Worktree:** the phase worktree (every path below is relative to it, and every analog was verified git-tracked with `git ls-files`)

All line numbers were read this session at HEAD `f4db5ddb1` (origin/main `90f5c9ceb` plus two docs commits). Re-measure the function's latest definition with `grep -alE "FUNCTION (public\.)?ops_staleness_check" supabase/migrations/*.sql` immediately before authoring (as of this mapping it returns `20261020120000_ops_staleness_check.sql` and `20261127130000_cron_destinations_exact.sql`; the newest migration on disk is `20261201090000_okx_legacy_fill_fee_sign.sql`).

## File Classification

| New/Modified File | Role | Data Flow | Closest Analog | Match Quality |
|-------------------|------|-----------|----------------|---------------|
| `supabase/migrations/<stamp>_ops_staleness_delivery_and_episodes.sql` (NEW; suffix must NOT be `_ops_staleness_check.sql`) | migration (SECDEF function re-base) | event-driven (pg_cron tick, async pg_net) | `supabase/migrations/20261127130000_cron_destinations_exact.sql` | exact (same function, re-base) |
| `supabase/migrations/down/<stamp>-rollback.sql` (NEW) | migration (manual rollback) | batch | `supabase/migrations/down/20261127130000-rollback.sql` | exact |
| `supabase/schema/functions/ops_staleness_check.sql` (REGENERATE, `npm run schema:functions`) | config (generated snapshot) | transform | itself, `@generated` header lines 1-5 | exact |
| `supabase/tests/test_ops_staleness_check.sql` (EDIT: twins, new arms D1-D8, E1-E7, S4/S5 rewrite, sentinel) | test (SQL gate) | request-response | itself (arms S1..G1) | exact |
| `scripts/pg-lane/fixtures/34-fixture-pg-net-stand-in.sql` (EDIT additive: `net._http_response`) | test fixture | CRUD (stand-in table) | itself (`net._lane_posts`, lines 48-58) | exact |
| `analytics-service/routers/cron.py` (`ProberCadenceAlert`, `_escalate_prober_cadence_gap`, `_CRON_SYNC_HEARTBEAT_METADATA_KEYS`, `_cron_sync_heartbeat_row`) | route + writer | request-response | itself (lines 1997-2119, 2930-3016) | exact |
| `analytics-service/tests/test_prober_cadence_alert.py` (EDIT) | test | request-response | itself (`_body`, `client`, window tests) | exact |
| `analytics-service/tests/test_cron_router.py` (`TestCronSyncHeartbeat`, `_HEARTBEAT_KEYS`) | test | request-response | itself (lines 8159-8258, 8566) | exact |
| `analytics-service/services/mt5_validation_liveness.py` (`_ScrubReaderState`, reader symbols) | service (row reader) | event-driven / polling | itself (lines 307-561) | exact |
| `analytics-service/services/mt5_session_monitor.py` (reader-bound arm only, lines 402-412) | service (loop arm) | event-driven | the probe's own timeout arm, lines 380-399 | exact |
| `analytics-service/services/ops_alert.py` | service | request-response | NO CODE CHANGE recommended (docstring only) | n/a |
| `analytics-service/tests/test_mt5_validation_liveness.py` (EDIT: `_ScrubSink`, reader tests) | test | event-driven | itself (lines 595-790, 1094-1120) | exact |
| `analytics-service/tests/test_mt5_session_monitor.py` (EDIT: reader arm feeds counter) | test | event-driven | `test_mt5_validation_liveness.py` probe tick-arm test (lines 560-572, ERROR-record count assertion) | role-match |
| `analytics-service/tests/test_ops_alert.py` (EDIT/ADD: N3 two-credited-captures test) | test | request-response | itself, `test_a_relapse_inside_the_rule_interval_is_not_credited_and_a_failed_email_retries` (lines 1046-1090) with fixture `chan` (lines 82-125) | exact |
| `analytics-service/tests/test_alert_path_handlers_log_at_error.py` (EDIT: entries leave) | test (AST pin) | transform | itself (lines 402-406, 455-499) | exact |
| `scripts/prod-prober/arms/cron-obs.mjs` (body-status judge, ops-staleness observer step, match-job binding) | arm (prober) | request-response (psql read) | itself (`judgeCronObs` 360-484, `judgeLedgerFanout` 495-563, `LEDGER_FANOUT_*` 188-234) | exact |
| `scripts/prod-prober/arms/freshness.mjs` (strategy-mode statement, parser, judge, suppression) | arm (prober) | request-response (psql read) | itself (`FRESHNESS_KEYS_SQL` 116-148, `parseFreshnessRows` 225-272, `judgeFreshness` 287-365, `run` 371-486) | exact |
| `scripts/prod-prober/run.mjs` (`DEFECT_KINDS`, `ARM_FIXTURE_TABLE`, `KIND_ASSERTIONS`, `fixtureSql`, `SELF_TEST_SCENARIOS`, hand scenarios) | harness | transform | itself (lines 155, 189-226, 994-1124, 1157-1314, 1383-1411, 1595-1686) | exact |
| `scripts/prod-prober/fixtures/cron-obs/*.json` (rewrite `{"ok":true}` bodies; add body/observer fixtures) | test fixture | transform | `fixtures/cron-obs/ok.json`, `ledger-fanout-failed.json` | exact |
| `scripts/prod-prober/fixtures/freshness/*.json` (add strategy-mode fixtures) | test fixture | transform | `fixtures/freshness/bound-plus-one.json`, `ok.json` | exact |
| `src/__tests__/prod-prober-wiring.test.ts` (`EXPECTED_DEFECT_KINDS` 850, `toBe(109)` 1943, new match-job pin) | test | transform | itself, WR-02 describe block 3209-3252 | exact |
| `analytics-service/tests/test_ops_staleness_parity.py` (retarget `_migration_text`) | test | transform | itself (line 81-82 glob) | exact |
| `src/__tests__/outagealert-migration-schedules-nothing.test.ts` (second subject) | test | transform | itself (`SUFFIX`, line 44) | exact |
| `scripts/mutation-floors.mjs`, `src/__tests__/mutation-runner-floors.test.ts`, `mutation-annotation-parser.test.ts`, `ci.yml` sentinel rows (census moves) | config / test | transform | read figures off `node scripts/mutation-runner/run.mjs` | process, not code |
| `TODOS.md`, `CHANGELOG.md`, `VERSION`, `package.json`, `docs/runbooks/ops-staleness-go-live.md`, `docs/runbooks/match-engine.md` (records plan) | docs | n/a | prior ship PRs | process |

## Pattern Assignments

### `supabase/migrations/<stamp>_ops_staleness_delivery_and_episodes.sql` (migration, event-driven)

**Analog:** `supabase/migrations/20261127130000_cron_destinations_exact.sql` (Phase 242). Re-base ONLY the fourth body (lines 495-717) byte for byte apart from the delta. Do not carry the other three bodies or the CHECK, so the file holds ONE function copy.

**File skeleton to copy** (line numbers in the 242 file):
- Header block explaining the defect, the delta, the function order and the gates (lines 1-126). Keep the `prod-body-ack:` pragma idiom (lines 98-112): one pragma line, value is the `live` column (fifth tab field) of `node scripts/sql-body-normalize.mjs --diff-bodies supabase/schema/functions/ops_staleness_check.sql supabase/schema/baseline.sql`, "earned only if VAC-04 on the PR reports the same hash for PROD", never edit a pragma to match a log.
- `BEGIN;` (line 128) then `SET LOCAL lock_timeout = '3s';` (line 130). No ALTER TABLE is needed this time.
- Function header (lines 495-500):
```sql
CREATE OR REPLACE FUNCTION public.ops_staleness_check()
RETURNS BIGINT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $ops$
```
- Owner-alone ACL restated after the body (line 720): `REVOKE ALL ON FUNCTION public.ops_staleness_check() FROM PUBLIC, anon, authenticated, service_role;`
- `DO $verify$ ... $verify$;` then `COMMIT;` (lines 723-825).

**DECLARE constants idiom to extend** (lines 501-534). New constants go in the same block, each declared once and cited by symbol; add `c_inflight_grace CONSTANT INTERVAL := '120 seconds';` and `c_pgnet_ttl_default CONSTANT INTERVAL := '6 hours';` beside these:
```sql
  c_cron_sync_ceiling CONSTANT INTERVAL := '2 days';
  c_backfill_kinds CONSTANT TEXT[] := ARRAY['derive_broker_dailies','derive_allocator_equity'];
  c_backfill_ceiling CONSTANT INTERVAL := '30 minutes';
  c_watchdog_interval CONSTANT INTERVAL := '60 seconds';
  ...
  c_allowed_origins CONSTANT TEXT[] := ARRAY['https://quantalyze-analytics-production.up.railway.app', 'http://127.0.0.1:9'];
```
Copy comment style (`-- ⛔`, `-- ⚠️`) and the "DECLAREd because plpgsql compiles the body WHOLE" rule (lines 164-167): every new `v_*` variable goes in DECLARE.

**Previous-row and heartbeat read idiom (copy the shape for the "previous observer row" read)** (lines 538-552). The two-newest-closed-rows subselect is the exact analog for "newest TWO closed `cron_sync` rows both carry `run_failed = 1`" and for `ORDER BY completed_at DESC, id LIMIT 1` over `cron_name = 'ops_staleness_check'`:
```sql
  SELECT max(r.completed_at) INTO v_cs_last
    FROM public.cron_runs r
   WHERE r.cron_name = 'cron_sync'
     AND r.completed_at IS NOT NULL;

  SELECT count(*) FILTER (WHERE t.status = 'error') INTO v_cs_errs
    FROM (
      SELECT r.status
        FROM public.cron_runs r
       WHERE r.cron_name = 'cron_sync'
         AND r.completed_at IS NOT NULL
       ORDER BY r.completed_at DESC
       LIMIT 2
    ) t;
```
Read the previous observer row BEFORE the INSERT at line 614 (RESEARCH Pattern 1). Add `id` to the ORDER BY for a deterministic tie-break (the gate freezes `now()`).

**NULL leg first, explicitly** (lines 554-565). Keep this exact rule for every new condition; the comment is the house justification ("a bare interval comparison against NULL yields NULL, which every IF in plpgsql treats as FALSE"):
```sql
  IF v_cs_last IS NULL THEN
    v_cs_cause := 'never_ran';
  ELSIF v_cs_last < now() - c_cron_sync_ceiling THEN
    v_cs_cause := 'heartbeat_stale';
  ELSIF v_cs_errs >= 2 THEN
    v_cs_cause := 'two_consecutive_errors';
  END IF;
```
The third leg (`two_consecutive_errors`, lines 563-564) is the one this phase replaces with `run_failed` (both newest rows `metadata.run_failed = 1`) plus key-tag episode logic. `never_ran` and `heartbeat_stale` stay as 242 left them (RESEARCH Open Question 4).

**Observer row INSERT, before any outbound call** (lines 613-632). Keep the INSERT first; change to `INSERT ... RETURNING id INTO v_obs_id` and extend `metadata` with `posts` placeholder, `episode`, `delivery_checked`, `delivery_failed`, `delivery_unknown`, `delivery_cause`:
```sql
  INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status, error, metadata)
  VALUES (
    'ops_staleness_check',
    now(),
    now(),
    CASE WHEN v_cs_cause IS NOT NULL OR v_bf_cause IS NOT NULL THEN 'error' ELSE 'ok' END,
    CASE ... format('ops_staleness_check: cron_sync=%s backfill=%s', COALESCE(v_cs_cause, 'ok'), COALESCE(v_bf_cause, 'ok')) ...,
    jsonb_build_object(
      'cron_sync_cause', v_cs_cause,
      'cron_sync_gap_minutes', v_cs_gap,
      'backfill_cause', v_bf_cause,
      'backfill_gap_minutes', v_bf_gap
    )
  );
```
`cron_runs.status` admits only `running`/`ok`/`error` (baseline CHECK `cron_runs_status_check`), so a delivery failure is `error` status with `metadata.delivery_cause` set, never a fourth status. Note the early `RETURN 0` at lines 634-637 ("Healthy on both arms: nothing to page") must now also consider recovered posts and a failed-delivery re-post, so it is no longer an unconditional exit when the arms are healthy.

**Vault + settings + allow-list guards (copy VERBATIM, they are what gate twins S10/S13/W1/K1 edit)** (lines 639-670):
```sql
  SELECT count(*), max(decrypted_secret) INTO v_cnt, v_key
    FROM vault.decrypted_secrets
   WHERE name = 'analytics_service_key';
  IF v_cnt > 1 THEN
    RAISE EXCEPTION 'analytics_service_key is not unique in vault (% rows) — refusing to pick one', v_cnt;
  END IF;
  IF v_key IS NULL OR btrim(v_key, E' \t\r\n') = '' THEN
    RAISE EXCEPTION 'analytics_service_key missing from vault — refusing to send a null header';
  END IF;
  ...
  IF NOT (v_url = ANY (c_allowed_origins)) THEN
    RAISE EXCEPTION 'analytics_service_url in system_settings is not an allowed destination — refusing to post the analytics service key. The offending value is deliberately NOT echoed here; read it with an admin session. Allowed: exactly %', array_to_string(c_allowed_origins, ' or ');
  END IF;
```
These RAISEs stay BEFORE the first `net.http_post`. The new delivery check is read-only bookkeeping and must not add a RAISE after a post (RESEARCH Pattern 1, four reasons).

**Post idiom (copy for every new post kind; add `event`/`subjects`/`run_failed` fields to `jsonb_build_object`)** (lines 677-694):
```sql
    SELECT net.http_post(
             url := v_url || '/api/prober-cadence-alert',
             headers := jsonb_build_object(
                          'Content-Type', 'application/json',
                          'X-Service-Key', v_key
                        ),
             body := jsonb_build_object(
                       'cron_name', 'cron_sync',
                       'gap_minutes', v_cs_gap,
                       'ceiling', c_cron_sync_ceiling::text,
                       'detected_at', now(),
                       'cause', v_cs_cause
                     ),
             timeout_milliseconds := 60000
           ) INTO v_req;
    v_posts := v_posts + 1;
```
The 242 body OVERWRITES `v_req` on each post (lines 692, 711). The delta is to collect each returned id with its `kind` into a jsonb array, then `UPDATE public.cron_runs SET metadata = metadata || jsonb_build_object('posts', ...) WHERE id = v_obs_id` in the same transaction. The `net.http_post` named-argument call shape (`url`, `headers`, `body`, `timeout_milliseconds`) must stay exactly pg_net's own names because the lane stand-in resolves by name (fixture 34 lines 15-27).

**Delivery-failure predicate (no migration analog; write from RESEARCH Pattern 1 and "Code Examples")**: `net._http_response` is read NOWHERE in `supabase/migrations/**` code (every hit of `_http_response` in migrations is a comment, verified by grep this session). Write NULL-safe: failed when `r.status_code IS NULL OR r.status_code NOT BETWEEN 200 AND 299 OR r.timed_out IS TRUE OR r.error_msg IS NOT NULL`; select only `id, status_code, timed_out, error_msg, created`, never `headers` or `content`. PROD facts (Wave 0, RESEARCH lines 598-604): owner `postgres` can SELECT, pg_net 0.20.0, `pg_net.ttl` = 6 hours, `timed_out` is populated.

**Narrow `check_unreadable` handler (NO migration analog):** `grep -ran "EXCEPTION WHEN \(undefined_table\|insufficient_privilege\|invalid_schema_name\)" supabase/migrations/*.sql` returns nothing. The only handler idiom in this tree is the gate arms' `EXCEPTION WHEN OTHERS THEN GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT, v_state = RETURNED_SQLSTATE` (test file lines 169-172). In the function, wrap ONLY the `net._http_response` read, catching 42501, 42P01 and 3F000 by condition name, and set `delivery_cause := 'check_unreadable'`. The same shape guards `current_setting('pg_net.ttl', true)` (fallback to `c_pgnet_ttl_default`; an uncaught interval-cast error is the same dead-alarm failure as a RAISE). `scripts/lint-sql-gates.mjs` rule R1 polices the GATE corpus for exception-handler probes, not migrations.

**Verify block (catalogue only, copy structure)** (lines 727-823). Copy the DECLARE, the FOREACH over one name (`ops_staleness_check` only), checks 0-4 verbatim (one overload; no args; SECDEF + pinned search_path by value `regexp_replace(v_srchpath, '\s', '', 'g') <> 'search_path=public,pg_catalog'`; `aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner)))` owner-alone; comment-stripped body `regexp_replace(regexp_replace(pg_get_functiondef(v_fn), '/\*.*?\*/', '', 'gs'), '--.*', '', 'gn')` carries both origins). Needles are assembled by concatenation so no needle is a second raw copy of text a twin counts (lines 740-745). Drop the CHECK checks (this file does not touch the constraint). Add the `net._http_response` catalogue assertion (five columns and owner SELECT) guarded by `to_regclass('net._http_response') IS NOT NULL` with a `RAISE NOTICE` skip (RESEARCH Pitfall 4; the local-stack lane's pg_net presence is a Wave 0 measurement, `scripts/local-stack/capability-probe.mjs:93-97` only checks the extension). The verify block asserts neither guard lines nor post lines nor the delivery predicate (header lines 75-82 explain: a mutated apply must not abort).

**Do NOT:** read any rows in the verify block (`scripts/lint-migration-data-dependence.mjs` refuses it, no opt-out); put the dotted schedule call even in a comment (`src/__tests__/outagealert-migration-schedules-nothing.test.ts` scans raw text); name the file `*_ops_staleness_check.sql` (`analytics-service/tests/test_ops_staleness_parity.py:82` and the TS census line 44 each assert exactly one match); edit the applied 242 file.

**Header comment correction (flag to the planner, the cited location was wrong):** RESEARCH says the "that absence is itself the next tick's evidence" sentence is at `20261127130000...sql:379-385`. Lines 379-385 are inside the `prod_prober_cadence_check` body (grep: the only hit in the 242 file is line 385). The ops function's own comment is lines 672-676 ("An alarm that catches its own delivery failure and returns normally reports success for a message nobody received"), and the "absence is itself the next tick's evidence" sentence for the ops function is at `20261020120000_ops_staleness_check.sql:70-71`. The new body must rewrite lines 672-676's equivalent to describe the code that now reads delivery. The gate's S10 failure message also carries the sentence (`test_ops_staleness_check.sql:704`, "the absence is the next tick's evidence"); S10 itself stays (a refusal RAISE still rolls back the observer row), but the message and arm header (lines 50-53) should be reworded to say the prober's absence step reads it.

---

### `supabase/migrations/down/<stamp>-rollback.sql` (migration rollback, batch)

**Analog:** `supabase/migrations/down/20261127130000-rollback.sql`. It carries NO transaction statements (comment lines 4-7: run via `psql --single-transaction -v ON_ERROR_STOP=1 -f <file>`), runs the marker query first (lines 9-14), and keeps the ledger row in place (lines 29-34).

**Header pattern** (lines 1-46): title, "Manual, off the auto-apply path", the single-transaction command, the marker query verbatim:
```sql
--   SELECT shobj_description(oid, 'pg_database') AS which_database
--     FROM pg_database WHERE datname = current_database();
```
plus the "THE MIGRATION LEDGER ROW IS LEFT IN PLACE" paragraph naming `supabase migration repair --status reverted <stamp>`.

**Precondition (catalogue only, copy shape from lines 50-69):**
```sql
SET LOCAL lock_timeout = '3s';
DO $precondition$
DECLARE ... BEGIN
  v_oid := to_regprocedure('public.ops_staleness_check()');
  IF v_oid IS NULL THEN
    RAISE EXCEPTION 'Rollback <stamp> refused: public.ops_staleness_check() does not exist. Nothing was changed. Run the marker query in this file''s header first.';
  END IF;
  IF position('<a token only the NEW body carries, e.g. c_inflight_grace>' IN pg_get_functiondef(v_oid)) = 0 THEN
    RAISE EXCEPTION 'Rollback <stamp> refused: ... does not carry the migration being rolled back. Nothing was changed.';
  END IF;
END
$precondition$;
```
Then re-issue the 242 body of `ops_staleness_check` (the down file for 242 re-issues bodies verbatim, e.g. its `ops_staleness_check` block ends at lines 625-650: the `CREATE OR REPLACE ... AS $ops$ ... $ops$;` followed by `REVOKE ALL ON FUNCTION public.ops_staleness_check() FROM PUBLIC, anon, authenticated, service_role;`). Here the restored body is the 242 text (lines 495-717 of the 242 migration), NOT the 20261020 body the 242 rollback restores. Postcondition (catalogue only; lines 652-673 shape): assert the new-body token is absent and the 242 token (`c_allowed_origins` plus `two_consecutive_errors`) is present.

---

### `supabase/tests/test_ops_staleness_check.sql` (SQL gate, request-response)

**Analog:** itself. Edit in place; add arms in the same idiom.

**RED-UNDER-SETUP list (line 111, a single JSON line):** replace the last element `"supabase/migrations/20261127130000_cron_destinations_exact.sql"` with the new migration while KEEPING `20261127130000` earlier in the list as the base (the header lines 7-18 explain: the last list entry is the live `CREATE OR REPLACE`). So both stay: `..., "supabase/migrations/20261020120000_ops_staleness_check.sql", "supabase/migrations/20261127130000_cron_destinations_exact.sql", "supabase/migrations/<new>.sql"]`. The 242 file ALSO replaces three other functions and the CHECK, so it must stay applied; only the ops body is superseded.

**LANE-ONLY header (line 110) stays byte-equal** (`net._lane_posts`, fixture 34, job `sql-mutation`); the register at `src/__tests__/contracts/ci-anti-skip-gate.contract.test.ts:762-771` needs no change because the file stays LANE-ONLY on the same fixture.

**Twin re-pointing.** Every edit-kind twin names the 242 file and the three 4-body needles carry `"occurrences":4,"nth":4` (S10 line 693, S13 line 714, W1 line 818, K1 line 867). In the one-body new file those become `occurrences:1` with no `nth`, and `file` becomes the new migration. The twin format (copy exactly; example S1, line 210):
```
  -- RED-UNDER-M: {"arm":"S1","apply":[{"kind":"edit","file":"supabase/migrations/20261127130000_cron_destinations_exact.sql","find":"IF v_cs_last IS NULL THEN","replace":"IF FALSE THEN","occurrences":1}]}
```
The G1 twin (line 912) is a `sql` step, not an edit, and stays as is. Grammar and rules: `scripts/mutation-runner/GRAMMAR.md` (`occurrences` and `nth` at lines 426-437). Needles are counted over the RAW migration text, header comments included, so each new needle must be unique in the new file.

**New-arm idiom (copy S2's structure, lines 237-299):** (1) delete the previous arm's seed rows by id (`DELETE FROM public.cron_runs WHERE id = ANY (v_seed_cr)`, lines 238-241), (2) plant rows at explicit offsets with `INSERT ... RETURNING id INTO v_id; v_seed_cr := v_seed_cr || v_id;` (lines 244-247), (3) `DELETE FROM net._lane_posts;` and snapshot `v_obs_before` (lines 248-250), (4) call inside `BEGIN ... EXCEPTION WHEN OTHERS THEN v_raised := true; GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT; END;` (lines 252-259), (5) prose `RED-UNDER:` block followed by the `RED-UNDER-M` line, then assertions that name the arm in `RAISE EXCEPTION 'TEST FAILED (D1): ...'`. Assert about the observer row the arm caused using the id snapshot (lines 228-235):
```sql
  SELECT count(*) INTO v_obs_n FROM public.cron_runs r
   WHERE r.cron_name = 'ops_staleness_check' AND r.id <> ALL (v_obs_before);
  SELECT r.status, r.error, r.metadata INTO v_obs_status, v_obs_error, v_obs_meta
    FROM public.cron_runs r
   WHERE r.cron_name = 'ops_staleness_check' AND r.id <> ALL (v_obs_before) LIMIT 1;
```
Every identity must carry a digit (`D1`, `E3`, never a bare letter): `sectionOfIdentity` in `scripts/mutation-runner/run.mjs` only collapses `-SETUP` sub-arms when a digit precedes (header lines 77-83). Setup guards use `-SETUP` identities with no twin (S1-SETUP, lines 154-175).

**Single-transaction trap for the delivery arms (RESEARCH Pitfall 1):** the whole gate is one `BEGIN; DO $$ ... ROLLBACK;` (lines 113-115, 928-930), so `now()` is constant and every observer row shares `completed_at`. Each delivery arm must start with `DELETE FROM public.cron_runs WHERE cron_name = 'ops_staleness_check';` and plant the previous row with an explicit offset (`now() - interval '1 hour'`), carrying a `metadata->'posts'` array of ids that match inserted `net._http_response` rows.

**S4/S5 change meaning.** Today S4 (lines 350-395) asserts two `error` rows page `two_consecutive_errors` and S5 (lines 397-439) asserts one error beside an ok pages nothing. RESEARCH SQL arm plan: S4 becomes two rows with `metadata.run_failed = 1` posting cause `run_failed`; S5 becomes two plain `error` heartbeats from one flaky key posting ZERO. Rewrite their twins (they are not a re-point). The retired cause string appears in S4's assertion (line 393).

**Sentinel (lines 89-91, 927):** `RAISE NOTICE 'ALL 16 ARMS EXECUTED (S1,S2,...,G1): ...'` carries the integer and the roster; update BOTH when adding arms. A 16/16 arm baseline measured by the research run: `node scripts/mutation-runner/run.mjs --file supabase/tests/test_ops_staleness_check.sql` prints `arms: 16/16/0`, `biting: 16`, exit 2 (diagnostic, never 0).

**Census moves (RESEARCH Pitfall 5, do not do arithmetic):** run the full runner once and read each figure off its output, then `grep -a` for the old figure across `scripts/mutation-floors.mjs` (`ARMS_FLOOR` by symbol: `grep -nE '^export const (FILES_FLOOR|ARMS_FLOOR|WAIVED_CEILING)' scripts/mutation-floors.mjs`), `src/__tests__/mutation-runner-floors.test.ts:2452` (the `file test_ops_staleness_check.sql: sections 16 / judged 16 / annotated 16 / waived 0 / biting 16` row), `mutation-annotation-parser.test.ts` (`armsSeen`, `stepsSeen`), `.github/workflows/ci.yml` per-file sentinel row, `ci-anti-skip-gate.contract.test.ts`, `drift-check-scripts.test.ts`, `gate-family-meta.test.ts`. `WAIVED_CEILING` stays 0; no waivers.

---

### `scripts/pg-lane/fixtures/34-fixture-pg-net-stand-in.sql` (fixture, CRUD)

**Analog:** itself. Add additively, after `net._lane_posts` (lines 48-58), the real-column response table:
```sql
CREATE TABLE IF NOT EXISTS net._lane_posts (
  id                   BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  url                  TEXT NOT NULL,
  body                 JSONB,
  ...
  called_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);
```
New table (columns per pg_net docs): `net._http_response (id BIGINT, status_code INTEGER, content_type TEXT, headers JSONB, content TEXT, timed_out BOOLEAN, error_msg TEXT, created TIMESTAMPTZ NOT NULL DEFAULT now())`, with `CREATE TABLE IF NOT EXISTS`. Edit the header sentence at lines 32-35 ("`net._http_response` is deliberately NOT modelled here ...") to say it IS modelled now and why, and keep "NEVER APPLIED TO TEST OR PROD" (lines 37-42). A pg_net 401 is driven by inserting a row with `id` equal to a recorded `net._lane_posts.id` and `status_code = 401`. The stand-in `net.http_post` returns the recording row's id (lines 75-80), which is what lets the arm join the two. The three gates that apply fixture 34 (`test_ops_staleness_check.sql`, `test_cron_sync_tick.sql`, `test_prod_prober_cadence.sql`) are unaffected by an extra table. This fixture is a model of pg_net, not pg_net: PROD behaviour is proven by the Wave 0 read plus the post-apply read.

---

### `analytics-service/routers/cron.py` (route + heartbeat writer)

**Analog:** itself.

**`ProberCadenceAlert` (lines 2930-2948), add optional fields following the existing "optional and backward compatible" idiom:**
```python
class ProberCadenceAlert(BaseModel):
    cron_name: str
    gap_minutes: int | None
    ceiling: str
    detected_at: datetime
    # Optional and backward compatible (Phase 164.6.8 plan 01): ...
    cause: str | None = None
```
Add `event: Literal["outage", "recovered"] = "outage"` and `subjects: list[str] | None = None` (each `^[0-9a-f]{8}$`, at most 20). A `Literal` makes a typo a 422 (the new SQL delivery check then reports it) instead of `ops_alert._normalise_event` silently paging a recovery as an outage. `gap_minutes` stays required-but-nullable (comment lines 2936-2941).

**`_escalate_prober_cadence_gap` (lines 2974-3016): the hardcode to branch is line 3009 `event="outage",` and the `logger.error` text at 2992-3000 ("exceeded the measured cadence ceiling"):**
```python
    await ops_alert.page(
        _CRON_NAME_TO_ALERT_SOURCE.get(alert.cron_name, "unrecognised"),
        alert.cause or "cadence_gap",
        event="outage",
        since=since,
        detail=(f"cron_name={alert.cron_name} last contact {gap_display} min ago "
                f"(ceiling {alert.ceiling}, detected {detected_display})"),
        extra_tags={"prober_cadence_alert": alert.cron_name},
    )
```
Tags travel in `extra_tags`, NOT `detail`: `scrub_alert_detail` replaces every run of five or more digits with `<digits>` and would corrupt an eight-hex tag (RESEARCH Pattern 5; `extra_tags` values are capped at `_OPS_ALERT_TAG_MAX`, `ops_alert.py:562-563`). Keep `since` computed from `gap_minutes` (lines 3001-3005).

**Heartbeat writer (lines 1992-2119):** `_CRON_SYNC_HEARTBEAT_METADATA_KEYS` is a closed counters-only frozenset (lines 1997-2011) and `_cron_sync_heartbeat_row` filters with `_is_counter` (lines 2043-2058), which does NOT admit a list, so `non_ok_key_tags` needs its own branch:
```python
    for key in _CRON_SYNC_HEARTBEAT_METADATA_KEYS:
        value = body.get("trades_fetched_at_stamped" if key == "stamped" else key)
        if _is_counter(value):
            metadata[key] = value
```
Add `run_failed` (1 when `aborted is not None`, `no_strategy_backed_keys` / `no_key_synced` in `problems`, or every processed key non-ok) and `non_ok_key_tags` (sorted, at most 20 eight-hex md5 tags, `hashlib.md5(str(key_id).encode(), usedforsecurity=False).hexdigest()[:8]`). Compute them next to the existing `problems` list (lines 2071-2109) so there is ONE definition; honour the "ONE DEFINITION" comment (lines 2018-2040) by deriving the non-ok set from `_NON_OK_STATUSES` (lines 181-188) and `fetch_degraded`, not a second hand list. "Every processed key non-ok" must use the response arithmetic `synced == 0 and deferred == 0 and (total_keys - skipped_no_strategy) > 0`; `total_keys` includes `skipped_no_strategy` (response, lines ~2286, 2851). The `results` list is capped at `RESULTS_CAP = 50` non-ok first (lines 120, 2839-2848). The writer must never write an id: `aborted` text is the class name and status code only (lines 2062-2069); copy that discipline.

**Tests that pin the closed set (must be edited deliberately):** `analytics-service/tests/test_cron_router.py` `_HEARTBEAT_KEYS` (lines 8159-8174) gains `run_failed` and `non_ok_key_tags`; `test_a_normal_run_writes_exactly_one_ok_row` (line 8240-8245) asserts EVERY metadata value is an int/float, which a list value breaks, so scope that assertion to the counter keys; `test_the_module_key_set_is_the_closed_set` (lines 8255-8259) compares the module set to the test's own copy.

---

### `analytics-service/tests/test_prober_cadence_alert.py` (route test)

**Analog:** itself. Reuse the fixtures and helpers: `_stub_founder_email` autouse (lines 62-71), `client` factory app (lines 74-91), `_body(...)` (lines 94-107; extend with `event=`, `subjects=` keyword params that default to omitted), `_scope_tags(spy)` (lines 135-138), `_FakeClock` (lines 46-60). Window assertions use `monkeypatch.setattr(ops_alert, "sentry_sdk", spy)`, `monkeypatch.setattr(ops_alert, "time", clock)` and `cron_mod._reset_prober_cadence_alert()` (lines 168-171 pattern):
```python
    spy = MagicMock()
    monkeypatch.setattr(ops_alert, "sentry_sdk", spy)
    clock = _FakeClock()
    monkeypatch.setattr(ops_alert, "time", clock)
    cron_mod._reset_prober_cadence_alert()
```
New tests: a body with `event: "recovered"` pages `event=recovered` (mutant: `event` ignored, recovered pages as outage); a typo event is a 4xx (copy the malformed-body test shape, lines 191-218: `assert 400 <= resp.status_code < 500`, `assert spy.capture_message.call_count == 0`, `assert not _error_records(caplog)`); `subjects` arrive as Sentry tags via `_scope_tags(spy)` and never in `detail`. Note the first test (lines 143-170) asserts exactly one route ERROR line and two helper ERROR lines for a default body, so the default (no `event`) path must stay byte-equivalent.

---

### `analytics-service/services/mt5_validation_liveness.py` (scrub reader)

**Analog:** itself. Symbols to change: `_ScrubReaderState` (lines 307-327), `_read_newest_scrub_row` (lines 377-391, REPLACE), `_advance_scrub_state` (lines 394-440), `_scrub_restart_recovery` (lines 443-477), `read_unscrubbed_validation_terminal` (lines 509-561), `READ_TICK_BOUND_S` (lines 299-304).

**Current select to replace (lines 377-391):**
```python
async def _read_newest_scrub_row() -> dict[str, Any] | None:
    supabase = get_supabase()

    def _select() -> Any:
        return (
            supabase.table("cron_runs")
            .select("id,completed_at,metadata")
            .eq("cron_name", MT5_TERMINAL_SCRUB_CRON_NAME)
            .order("completed_at", desc=True)
            .limit(1)
            .execute()
        )

    found = rows(await db_execute(_select))
    return found[0] if found else None
```
New shape (RESEARCH Pattern 6): `.gte("completed_at", cursor).order("completed_at").order("id").limit(10)`, then drop ids already seen at exactly the cursor timestamp in process (PostgREST has no tuple comparison). Keep `select("id,completed_at,metadata")` and the `cron_name` filter, both pinned by `tests/test_mt5_validation_liveness.py:680`.

**Row-identity cause (fixes N3).** Do NOT change `ops_alert.py`. The current cause is `kind or "unrecognised"` (line 425), so a second same-kind row inside the hour has window key `(mt5_terminal_scrub, refused, outage)` and `_admit_through_window` drops it (`ops_alert.py:383-385`, `(now - last) < OPS_ALERT_WINDOW_S`) and, even with the window skipped, the Sentry credit logic (`ops_alert.py:543-583`: `inside_rule_interval` makes the capture uncredited) would swallow it. Make row identity part of the cause (RESEARCH "Code Examples", `_row_cause`):
```python
def _row_cause(kind: str, row_id: object) -> str:
    tag = hashlib.md5(str(row_id).encode(), usedforsecurity=False).hexdigest()[:8]
    return f"{kind}:{tag}"[:64]
```
The recovered cause is `_RECOVERED_PREFIX + state.outstanding_cause` (line 414) and `(_RECOVERED_PREFIX + found.cause)[:64]` (line 473); keep that `[:64]` clamp (`OPS_ALERT_CAUSE_RE = "[a-z0-9_:.-]{1,64}"`, `ops_alert.py:105`). The `id` fallback identity when `id` is None is `f"completed_at:{row.get('completed_at')}"` (line 427): keep it.

**Reader failures (F6).** The outer handler is currently:
```python
    except Exception as exc:  # noqa: BLE001 - the control; see the module docstring
        try:
            logger.warning(
                "mt5 validation liveness: the scrub-row reader did not complete - "
                "the monitor tick continues (exc_class=%s)",
                type(exc).__name__,
            )
        except BaseException:  # noqa: BLE001 - IN-06 shape, no await inside
            logger.warning(
                "mt5 validation liveness: the scrub-row reader did not complete, "
                "and the failure could not be described"
            )
```
Move both calls to `logger.error` (the probe's twin at lines 261-272 is the exact analog: `logger.error(... exc_class=%s)` plus an argument-free `except BaseException` fallback that wraps no `await`). Add `read_failures` / `reader_paged` to `_ScrubReaderState` (keep the dataclass docstring style, lines 308-317) and an incrementing helper the monitor's `except asyncio.TimeoutError` arm also calls (a reader cancelled by `READ_TICK_BOUND_S` cannot update its own state). Page `mt5_terminal_scrub` / cause `reader_failed` at `_READER_FAILED_THRESHOLD = 3`, once per episode; do NOT write it to `ops_alert_open` (one row per source, keeps first cause; RESEARCH Open Question 3). `_scrub_restart_recovery`'s `logger.warning` at lines 461-466 moves to ERROR too.

**Cold start:** `_COLD_LOOKBACK_S = 7200` with a comment naming `mt5_session_monitor._MT5_SESSION_POLL_INTERVAL_CEILING_S` (`mt5_session_monitor.py:177`, cannot be imported: that module imports this one); keep only rows strictly after the newest `scrubbed` row within the lookback.

**Never raises:** the "never-raise" contract (docstring lines 509-525: "NEVER raises") and the single `except Exception` with an argument-free nested try stay.

**Monitor arm to edit (`mt5_session_monitor.py:400-412`):**
```python
        try:
            await asyncio.wait_for(
                read_unscrubbed_validation_terminal(),
                timeout=READ_TICK_BOUND_S,
            )
        except asyncio.TimeoutError:
            logger.warning(
                "mt5 session monitor: the scrub-row reader did not complete "
                "inside its %.1fs bound - the tick continues",
                READ_TICK_BOUND_S,
            )
```
Copy the probe's arm 24 lines above (lines 380-399) as the pattern: `logger.error(...)` then feed the reading (`note_outage_reading` there; the new counter function here). Do not add a second `wait_for` (the 245 comment at ~380-381 forbids it).

---

### `analytics-service/tests/test_mt5_validation_liveness.py` (reader tests)

**Analog:** itself. The fake sink is `_ScrubSink` (lines 595-625 of the scrub section): `table/select/eq/order/limit/execute` where `order` and `limit` are no-ops and `execute` returns `[self.newest]`. A cursor reader needs `.gte(...)`, a second `.order`, and a list-valued `rows` the fake filters by `(completed_at, id)`; extend the fake, keep `selected` and `filters` recording (the test at line 680-690 asserts `scrub_sink.selected == ["id,completed_at,metadata"]` and `filters == [("cron_name", "mt5_terminal_scrub")]`; update that test for the new filter and order calls, do not delete it).

Row factory (lines 636-648): `_row(row_id, kind, completed_at=_T0, **extra)`. Fixtures: `scrub_sink` (lines 652-656), `mt5_outage_pages` (`tests/conftest.py:286`), `ops_alert_open_store`. The reader driver: `async def _read(): await mt5_validation_liveness.read_unscrubbed_validation_terminal()`.

**Tests that pin today's shape and must move with the change (RESEARCH list, verified):** the two that name `_read_newest_scrub_row` or its WARNING arm: the monkeypatch in `test_a_read_that_times_out_is_logged_and_nothing_raises` (line 1118: `monkeypatch.setattr(mt5_validation_liveness, "_read_newest_scrub_row", _hangs)`), and `test_a_read_that_raises_is_logged_at_WARNING_and_nothing_raises` (lines 1094-1106) which pins `r.levelno == logging.WARNING`; edit it to ERROR with the pin. The existing "same row on the next tick does not page again" (`test_the_same_row_read_on_the_next_tick_does_not_page_again`, line 691) and "newer failed row pages again with its own cause" (line 701: asserts `[p.cause ...] == ["refused", "failed"]`, which becomes `refused:<tag>`, `failed:<tag>`) are updated, not deleted. New tests: a batch of 3 rows read in one tick, oldest first (mutant: `limit(1)` restored); cursor advances; B captures after A.

**"B captures" test shape:** drive the REAL `ops_alert` window and credit logic with Sentry stubbed to return event ids, using the `chan` fixture pattern from `tests/test_ops_alert.py:82-125` (spy + `FakeHttp` + `FakeClock` monkeypatched onto `ops_alert.sentry_sdk/httpx/time`, `spy.capture_message.return_value = "event-id"`), advance the fake clock 20 minutes between two same-kind failed rows with no `scrubbed` row between, and assert two admitted pages and two credited captures. The pin for the credit semantics is `test_a_relapse_inside_the_rule_interval_is_not_credited_and_a_failed_email_retries` (lines 1046-1090) which uses `chan.clock.advance(...)` and `ops_alert._SENTRY_CREDIT_MARGIN_S`. Add the matching mutant (cause without the row tag) and see it RED.

---

### `analytics-service/tests/test_alert_path_handlers_log_at_error.py` (ALRT-04 AST pin)

**Analog:** itself (Phase 245). The allowlist is keyed `<module>.<qualname>:<handler type>@<callee>` where `<callee>` is the matching `try` body's first awaited call, `asyncio.wait_for(x(...))` unwrapped to `x`. R4 fails on a STALE allowlist key, so entries must leave in the same change that moves the arm.

**Constant to delete with its last user (lines 402-406):**
```python
_PHASE_246_SCRUB_READER = (
    "PHASE 246 ALERTREADERS owns the scrub reader (`164.6.8-F6-SCRUB-READER-NEWEST-ONLY`, "
    "which hides its own read errors at WARNING). Phase 246 deletes this entry when it "
    "moves the arm to ERROR; the stale-entry rule fails the pin until it does."
)
```
**Entries that leave** (lines 455-499): in `mt5_validation_liveness`: `..._scrub_restart_recovery:Exception@ops_alert_open.read_open_page` (460-461); `...read_unscrubbed_validation_terminal:Exception@_read_newest_scrub_row` (462-463) and its `/fallback` (464-465); in `mt5_session_monitor`: `...run_mt5_session_monitor_tick:asyncio.TimeoutError@read_unscrubbed_validation_terminal` (496-497). Keys encode the first awaited call, so replacing `_read_newest_scrub_row` changes the key text for the surviving handler: re-derive keys by running the pin (`cd analytics-service && pytest tests/test_alert_path_handlers_log_at_error.py -x`), never by hand. `mt5_validation_liveness._parse_completed_at:ValueError@datetime.fromisoformat` (466-471) keeps its entry only if the function survives; reword the reason to drop "Phase 246 ALERTREADERS owns the reader". The F6 id in TODOS pointers (`164.6.8-F6-SCRUB-READER-NEWEST-ONLY`) appears in this file (lines 21-24, 403) and in `TODOS.md` only (grep this session); fix the docstring pointer at lines 21-24 in the same PR.

---

### `scripts/prod-prober/arms/cron-obs.mjs` (arm: body status + ops_staleness observer step)

**Analog:** itself.

**Body status judge: extend `judgeCronObs` after the existing non-2xx branch.** Current tail of the per-run loop (lines 446-481) already judges `r.id === ""` (`cron-no-observation`), transport (`cron-transport-error`), and non-2xx (`cron-non-2xx`), then logs the green case:
```js
    if (!(typeof r.statusCode === "number" && r.statusCode >= 200 && r.statusCode <= 299)) {
      defects.push({
        kind: "cron-non-2xx",
        subject: `response ${r.id}`,
        detail: `run ${r.runid} at ${r.startTime} → response id ${r.id} answered ${r.statusCode} at ${r.created}. ` +
          `Body (first 200 chars): ${r.contentHead || "<empty body>"}`,
      });
      continue;
    }
    log(`cron-obs: run ${r.runid} at ${r.startTime} → ${r.statusCode} (id ${r.id})`);
```
Insert the body judge before that `log` for a 2xx row only. `contentHead` is already in the row (`parseCronObsRows`, line 287; the SQL caps it with `left(coalesce(h.content, ''), 200)` at line 179). Per RESEARCH Pattern 7, extract `status` by `JSON.parse` of the head else regex `/"status"\s*:\s*"([a-z_]+)"/` (the head can be truncated at 200 characters so JSON.parse can fail); failing set `total_failure`, `degraded`, `kill_switch_unavailable`, `empty_universe` -> `cron-body-failed`; healthy `ok`, `partial`, `disabled`, `no_allocators`; empty, unextractable or unknown status -> `cron-body-unreadable`. For the new kinds print ONLY the extracted lower-case status token, never the body (the existing non-2xx detail already prints the first 200 chars; do not extend that to the new kinds).

**Observer step: copy `judgeLedgerFanout` (lines 495-563) as the pattern** (unconditional step, `seams.sql("cron-obs", SQL)`, `measureFail` branch, strict-shape parser, `addDefect(kind, "cron-obs", subject, detail, REMEDIES[kind])`):
```js
async function judgeLedgerFanout({ seams, log, addDefect }) {
  const lf = await seams.sql("cron-obs", LEDGER_FANOUT_SQL);
  if (lf.measureFail) {
    addDefect("measure-fail", "cron-obs", LEDGER_FANOUT_JOB, `the ledger fan-out read could not be performed at all: ${lf.measureFail}. An empty answer from a failed psql is NOT zero failed runs.`);
    return;
  }
  const c = parseLedgerFanoutRow(lf.stdout);
  if (c === null) { addDefect("measure-fail", "cron-obs", LEDGER_FANOUT_JOB, "... did not return exactly five integers ..."); return; }
  ...
```
and wire it into `run(ctx)` (lines 618-622) so it runs after `judgeMatchEngine` and `judgeLedgerFanout`: an earlier measure-fail must not hide a failing observer. Statement idiom: ONE statement, ONE row, COUNTS ONLY (`LEDGER_FANOUT_SQL`, lines 212-234, "`metadata` is never named" in its docstring lines 206-211). BUT the observer count over `public.cron_runs` needs `metadata->>'delivery_cause'` in a FILTER predicate; `LEDGER_FANOUT_SQL` forbids the token by wiring test (`prod-prober-wiring.test.ts:3240`: `expect(LEDGER_FANOUT_SQL).not.toMatch(/\bmetadata\b/)`), but that pin is for THAT constant only. For the new constant, only counts leave the database; never select `metadata` whole.

**Constants and binding (copy `LEDGER_FANOUT_*`, lines 188-204 and the wiring test).** Add `export const MATCH_ENGINE_JOB = "match_engine_cron"` used by `CRON_OBS_SQL` (line 162 `jobname = 'match_engine_cron'`) and by `judgeCronObs` (lines 383, 411), plus `OPS_STALENESS_JOB = "ops_staleness_check"` and `OPS_STALENESS_MIN_RUNS = 2`, with a wiring pin like the WR-02 block (below). Windows: runs in last 3h, delivery failures in last 11h (RESEARCH Pattern 9, assumption A5).

**REMEDIES (lines 243-258):** one entry per new kind, at least 40 characters and distinct from every other remedy of the arm (checked by the self-test, `run.mjs:1502-1509`). Remedy style: operator action sentence naming the manual steps and, for every pg_net kind, "never this prober" (`SELECT net.worker_restart()` precedent, lines 237-242).

**Never touch:** `cron.job_run_details.status` (banned token, line 11-21 header, enforced by the self-test); `headers` (banned token).

---

### `scripts/prod-prober/arms/freshness.mjs` (arm: strategy-mode)

**Analog:** itself.

**SQL constant idiom (lines 116-148):** text out, nothing cast to `date` in SQL, no id leaves the database, `left(md5(<id>::text), 8) AS tag`, `coalesce(to_char(x.newest, 'YYYY-MM-DD'), '')`. The RESEARCH Pattern 8 statement fits it (`strategies` LEFT JOIN `kn` and `sn` CTEs over `csv_daily_returns`). The self-test `WRITE_TOKENS` regex bans the words INSERT, UPDATE, DELETE, ALTER, CREATE, DROP, TRUNCATE, GRANT, REVOKE, COPY, and `;`, `headers`, `job_run_details.status` in ANY exported `*_SQL` constant of an arm in `SQL_ARM_MODULES` (`run.mjs:2232-2259`), and requires it to begin with SELECT or WITH.

**Parser idiom (lines 225-272):** `parseFreshnessRows` returns `{ rows }` or `{ error }` with STATIC error text naming only the record ordinal and column; never echoes a value (public issue). Copy the structure with strict regexes (`/^[0-9a-f]{8}$/` tags, `dayNumber(value)` strict-day check, lines 171-179).

**Judge idiom (lines 287-365):** pure, takes `(rows, log, tally)`, a `count(k)` closure, a defect shape `{ kind, subject, detail }`. The founder rule reuses `FRESHNESS_BOUND_DAYS` (line 85) and `dayNumber`:
```js
    const gap = ref - newest;
    if (gap <= FRESHNESS_BOUND_DAYS) {
      count("fresh", r.venue);
      continue;
    }
```
For the strategy mode, `gap = keyNewest - strategyNewest`, page only when `gap > FRESHNESS_BOUND_DAYS`, kind `freshness-stale`, subject `strategy#<tag>`. Suppression ("nothing pages twice"): build a Set of key tags that raised `freshness-stale` in the same run's key-mode pass and skip strategies whose `key_tag` is in it (counted `suppressedByKey`, logged). Key-mode defect subjects are `${venue}#${tag}` (line 298), so the Set must be built from the key tag, not the subject. The new `freshness-stale` REMEDY text (lines 157-158) is key-mode-specific; strategy mode needs either a distinct kind or an addition (RESEARCH reuses the kind; if reused, the REMEDY must cover both, and the self-test requires each remedy of an arm to be distinct).

**Orchestration (critical):** `run()` (lines 371-486) returns EARLY at three points: scope measure-fail (381), `scope.derived === 0` -> `freshness-no-scope` (398-408), and `scope.withTerminal === 0` -> measure-fail (409-418), plus parse errors (432-440). The strategy-mode read must NOT sit behind those early returns or a key-mode early exit hides a stale strategy. Structure it like `judgeLedgerFanout`'s relationship to `judgeMatchEngine` in cron-obs (`run` calls both; lines 618-622): split `run` into `judgeKeys` and `judgeStrategies`, or call the strategy step unconditionally, but the suppression Set needs the key pass's output, so pass it through (empty Set when the key pass could not run). Mirror the key path's guards: scope count vs rows parsed (lines 445-453) and an all-unjudged `measure-fail` subject `freshness strategies`.

**Header text to update:** lines 57-59 of the file's own header say "STRATEGY-mode series ... (orchestrator decision O6: recorded and routed, not built)". That claim is false after this phase; rewrite it. The only other repo mentions of `[233-STRATEGY-FRESHNESS-UNWATCHED]` are in `TODOS.md` (grep).

---

### `scripts/prod-prober/run.mjs` (harness registry)

**Analog:** itself. Everything lands in ONE commit per the harness rule (comments at lines 167-188: "its fixture, its remedy, its `KIND_ASSERTIONS` entry and both scenario counters in ONE commit").

- `SELF_TEST_SCENARIOS` (line 155, `export const SELF_TEST_SCENARIOS = 109;`) moves by exactly the number of scenarios added; the wiring test pins it at `src/__tests__/prod-prober-wiring.test.ts:1943` (`expect(SELF_TEST_SCENARIOS).toBe(109)`) and prints headers numbered 1..N (lines 1914, 1946-1948). The header numbering is auto (`scenario(title)`, lines 1422-1426); the control is the tail assertion at ~5674 (`printed === SELF_TEST_SCENARIOS`).
- `DEFECT_KINDS` (lines 189-226): add `cron-body-failed`, `cron-body-unreadable`, `cron-ops-staleness-absent` and `cron-ops-staleness-delivery-failed` in the cron block (lines 199-209). `ARMS_FLOOR` (line 152, 5) does not move (no new arm).
- `KIND_ASSERTIONS` (lines 1383-1411): one literal `(d) => d.kind === "<kind>"` per new kind. The plan-05 coverage extractor reads THIS source for literal `kind === "<k>"` comparisons.
- `ARM_FIXTURE_TABLE` cron-obs entry (lines 1172-1214): `greenSeamCalls: 3` becomes 4 (`TTL_SQL + CRON_OBS_SQL + LEDGER_FANOUT_SQL` + the new observer read), `kinds` array gains the four new kinds, `red` map gains one fixture file per new kind. Freshness entry (lines 1291-1313): `greenSeamCalls: 2` becomes 3; `makeSeams` stays `createSeams({ sqlRunner: fixtureSql({ freshness: data }) })`.
- `fixtureSql` (lines 994-1124) is substring-routed, in this order: `pg_net.ttl` (1000), `shobj_description` (1007), `net._http_response` (1012), `job_run_details` + `ledger_refresh_fanout` (1030), `public.cron_runs` (1047: the prober's own contact write), `csv_daily_returns` or `compute_jobs` (1063: freshness), `cron.job` (1092). A statement silently takes the FIRST matching branch, so (Pitfall 7): the new ops-staleness observer statement names `public.cron_runs` and would be answered by the contact-write branch (1047-1057), so add its branch BEFORE 1047 keyed on a token only it contains (`ops_staleness_check`); and it must not contain `net._http_response` or `pg_net.ttl`. The new strategy-mode statement names `csv_daily_returns` and would be answered by the per-key branch (1065-1084), so add a branch before 1063 keyed on a token only it contains (`public.strategies`). The match-engine body reuses the existing `net._http_response` branch (1012-1024), whose row layout is the 8 fields after `jobCount` (`runid, startTime, id, statusCode, timedOut, errorMsg, created, contentHead`); no layout change is needed for body status because `contentHead` is already column 9.
- Hand scenarios for what the table loop cannot express (loop asserts ONE defect per fixture): copy the ledger block at lines 1595-1686 (`runCronObs(overrides)` helper building `createSeams({ sqlRunner: fixtureSql({...}), clock: () => new Date(data.now) })` and `runProber({ arms: [CRON_OBS_MOD.ARM], env: { ...SELFTEST_ENV }, seams, armsFloor: 1, log: quiet })`, `onlyLfMeasureFail` helper, `scenario("...")`, `expect(...)` chain) for: all eight match statuses through the judge, an unknown status, a truncated head, the match-job binding. The freshness analog helper is `runFresh` / `onlyFrMeasureFail` (lines 1695-1713) for the strategy-mode guards (suppression, boundary gap 2 fresh and gap 3 pages, no-series counted, all-unjudged measure-fail).
- `FRESHNESS_GREEN_DEFAULT` (line 927) must gain default strategy rows so every existing freshness bundle stays green without opting in.
- Public output: details carry kinds, counts, tags, days only. The `shobj_description` marker branch (1007-1010) already answers the DB marker read; no new marker needed.

**Fixtures (`scripts/prod-prober/fixtures/cron-obs/`):** every existing green fixture carries the body `{"ok":true}` (e.g. `ok.json` rows, `ledger-fanout-failed.json` rows), which has no `status` and reddens under the new rule. Rewrite every `contentHead` (`401.json`, `timed-out.json`, `no-response.json` are not judged on body because they are not 2xx rows, but check each) to a realistic `{"status":"ok","processed":0,"skipped":6,"failed":0,...}` in the same commit. Fixture shape (copy `ok.json`): `_comment`, `now`, `ttl`, `jobCount`, `rows: [[runid, startTime, id, statusCode, timedOut, errorMsg, created, contentHead], ...]`, plus optional `ledgerFanout: {...}`; add `opsStaleness: {...}` the same way. Freshness fixture shape (copy `bound-plus-one.json`): `_comment` (names exactly what defect it isolates and "Every value here is synthetic."), `scope: {derived, withInputs, withTerminal}`, `rows: [{venue, tag, newestReturn, anchorNullReason, newestFlow, terminalDay, markDay, tinyDays, hasInputs}]`; add a `strategies` array.

---

### `src/__tests__/prod-prober-wiring.test.ts` (wiring pins)

**Analog:** itself.
- `EXPECTED_DEFECT_KINDS` (lines 850-878): a SORTED hand-typed list; add the four new kinds alphabetically (`cron-body-failed`, `cron-body-unreadable`, `cron-ops-staleness-absent`, `cron-ops-staleness-delivery-failed`). Test at line 880-883 compares `[...DEFECT_KINDS].sort()` to it; the next test (line 885) requires every kind exercised by the self-test by name.
- `expect(SELF_TEST_SCENARIOS).toBe(109)` (line 1943) and the explanatory `⭐ N -> M` comment chain (lines 1930-1942): add a dated line for this phase.
- New match-job pin: copy the WR-02 describe block (lines 3209-3252) which binds a constant to its sources of truth:
```ts
  const manifest = JSON.parse(readFileSync(MANIFEST_PATH, "utf8"));
  const jobs: Array<{ jobname: string; command: string; active: boolean }> = manifest.jobs;
  ...
  it("LEDGER_FANOUT_JOB is an ACTIVE manifest job whose command calls public.<LEDGER_FANOUT_FUNCTION>()", () => {
    expect(Array.isArray(jobs) && jobs.length > 0, "PRECONDITION: the manifest lists jobs").toBe(true);
    const entry = jobs.find((j) => j.jobname === LEDGER_FANOUT_JOB);
    expect(entry, `no manifest job is named ${LEDGER_FANOUT_JOB}`).toBeDefined();
    expect(entry!.active).toBe(true);
    expect(entry!.command).toContain(`public.${LEDGER_FANOUT_FUNCTION}()`);
  });
```
and its CALIBRATION case (lines 3244-3251: a renamed function or `_x` job is rejected). Import the new exports (the import list at lines 68-72 pattern). The manifest rows already exist for both jobs (`match_engine_cron` jobid 1 `SELECT public.match_engine_cron_tick();`, `ops_staleness_check` jobid 44 `SELECT public.ops_staleness_check();`); `scripts/prod-prober/cron-manifest.json` is NOT edited.

---

### `analytics-service/tests/test_ops_staleness_parity.py` and `src/__tests__/outagealert-migration-schedules-nothing.test.ts`

**Analog:** themselves. `_migration_text()` (`test_ops_staleness_parity.py:81-82`) globs `*_ops_staleness_check.sql` and asserts exactly one; it reads the 20261020 text (not the live body since 242), so retarget it to the NEWEST migration that defines the function (RESEARCH Pitfall 3 (a)), keeping the constants it compares. The TS census (`SUFFIX = "_ops_staleness_check.sql"`, line 44; `ANCHOR`, line 45; raw-text scan with `foldSqlConcatenations`, lines 58-70) needs the new suffix added as a second subject, keeping the original. The forbidden tokens are built from parts in the test so the test file does not itself contain the dotted call (lines 47-50); copy that when adding the second subject.

---

## Shared Patterns

### Fail-silent-healthy guards (NULL leg first, explicitly)
**Source:** `supabase/migrations/20261127130000_cron_destinations_exact.sql:554-565` (SQL) and `scripts/prod-prober/arms/cron-obs.mjs:497-516` (JS: `measureFail` before parse, parse `null` is a measure-fail never zero).
**Apply to:** every new SQL condition in the migration, every prober step (observer, strategy-mode, body status). An unreadable, empty, NULL or unparseable reading is a named defect or cause, never green.

### Observer row before any outbound call; RAISEs only before the first post
**Source:** `20261127130000...sql:613-632` (INSERT) and `:639-670` (guards), `:672-676` (comment: nothing swallows).
**Apply to:** the new migration. The delivery check is read-only bookkeeping and writes into the row; it never RAISEs after a post. Only `net._http_response` reads are wrapped in a narrow handler (the one exception, because it protects the alarm's ability to post).

### Public-output rule (prober output is copied into a public GitHub issue)
**Source:** `scripts/prod-prober/arms/freshness.mjs:66-77` and `scripts/prod-prober/arms/cron-obs.mjs:1-80` header ("NEVER PRINTS A VALUE, AND NEVER SELECTS `headers`").
**Apply to:** all new prober code: subjects are `<venue>#<tag>` or `strategy#<tag>` with `tag = left(md5(id::text), 8)`; details carry kinds, counts, days, hours; parse errors are STATIC text naming ordinal and column.

### Eight-hex md5 tag (SQL, JS, Python must agree)
**Source:** SQL `left(md5(api_key_id::text), 8)` (`freshness.mjs:134`); Python `hashlib.md5(str(key_id).encode(), usedforsecurity=False).hexdigest()[:8]` (RESEARCH Pattern 4, Python `_row_cause` analog).
**Apply to:** heartbeat `non_ok_key_tags` (Python writer), SQL key-episode state, the route's `subjects`, the strategy-mode tags, the scrub row-identity cause.

### Never-raise Python alert path (one `except Exception`, argument-free nested fallback, no await in fallback)
**Source:** `analytics-service/services/mt5_validation_liveness.py:261-272` (probe) and `mt5_session_monitor.py:413-430` (IN-06 comment).
**Apply to:** every changed scrub-reader handler (now ERROR, not WARNING). Gate: the ALRT-04 pin (`tests/test_alert_path_handlers_log_at_error.py`).

### Gate twin discipline (neuter, RED with named arm first, restore from byte backup, GREEN)
**Source:** `supabase/tests/test_ops_staleness_check.sql:93-99` header and every `RED-UNDER:` + `RED-UNDER-M:` pair; `scripts/mutation-runner/GRAMMAR.md`; the project rules in CLAUDE.md (never `git checkout`/`restore`/`stash` on uncommitted work; `cp` back and `cmp`).
**Apply to:** every new SQL arm, every pytest gate (a mutant per behaviour, e.g. "cause without the row tag", "`limit(1)` restored", "`event` ignored"), every prober scenario (neuter the failing set, the unknown-status leg, the truncation fallback, the `<=` bound, the suppression set). Record verbatim in the plan SUMMARY.

### Deploy order (cross-plan)
**Source:** RESEARCH Pitfall 6. A recovered post to an old route is accepted (pydantic ignores unknown fields) and PAGED AS AN OUTAGE. The migration merges AFTER the Python route (`ProberCadenceAlert.event/subjects`, heartbeat `run_failed`/`non_ok_key_tags`) has deployed; the prober plans have no ordering constraint.

### Verification and census ledger
**Source:** `grep -a` always; mutation floors read by symbol; `node scripts/lint-sql-gates.mjs --self-test` prints the 7-rule line; `node scripts/prod-prober/run.mjs --self-test` (109/109 today); `cd analytics-service && pytest ... && mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py` for every analytics plan (CI command at `ci.yml:4745`, run from `analytics-service/`).

## No Analog Found

| File / Element | Role | Data Flow | Reason |
|----------------|------|-----------|--------|
| Narrow `EXCEPTION WHEN insufficient_privilege / undefined_table / invalid_schema_name` handler inside the SECDEF function (`check_unreadable`) | migration body | request-response | No migration under `supabase/migrations/` uses a named-condition handler (grep returns zero). Use RESEARCH Pattern 1; the gate arms' `EXCEPTION WHEN OTHERS ... GET STACKED DIAGNOSTICS` idiom (`test_ops_staleness_check.sql:169-172`) is the closest syntax precedent. |
| `UPDATE public.cron_runs SET metadata = metadata || jsonb_build_object('posts', ...) WHERE id = v_obs_id` after the posts | migration body | CRUD | No migration updates its own observer row; every analog writes the row once. `INSERT ... RETURNING id INTO v_x` itself has precedent (`20260407164606_perfect_match.sql:203`, test file lines 244-246). The owner is RLS-exempt as the existing INSERT already relies on (RESEARCH Pattern 1). |
| Reading `net._http_response` from SQL code | migration body | request-response | Nothing in `supabase/migrations/**` code reads it (only comments). Prober reads it in `cron-obs.mjs:CRON_OBS_SQL` (lines 160-190) with a time-window join; the function instead joins by request id (`unnest(v_prev_ids) LEFT JOIN net._http_response r ON r.id = p.id`, RESEARCH Code Examples). |
| Episode/state machine carried in observer-row metadata (cohort flag, key tags, once-per-episode, recovered post) | migration body | event-driven | No existing function reads its own previous row for state. Use RESEARCH Pattern 3 transition table. |
| Cursor-batch `cron_runs` reader (`gte` plus in-process id set) | service | polling | Only the newest-row reader exists. `ops_alert_open.py` (one-row-per-source record) is a state-record analog, not a cursor. Use RESEARCH Pattern 6. |

## Metadata

**Analog search scope:** `supabase/migrations/**`, `supabase/migrations/down/**`, `supabase/schema/functions/`, `supabase/tests/test_ops_staleness_check.sql`, `scripts/pg-lane/fixtures/`, `scripts/local-stack/` (capability probe only), `scripts/prod-prober/{arms,fixtures,run.mjs}`, `scripts/mutation-runner/GRAMMAR.md`, `src/__tests__/{prod-prober-wiring,outagealert-migration-schedules-nothing,contracts/ci-anti-skip-gate.contract}.test.ts`, `analytics-service/{routers/cron.py,services/{ops_alert,mt5_validation_liveness,mt5_session_monitor}.py,tests/*}`.
**Files scanned:** about 35 opened or grepped; large files (`run.mjs` 6245 lines, `prod-prober-wiring.test.ts` 3320 lines, `cron.py` 3240 lines) were read by targeted non-overlapping ranges only.
**Tracked-source gate:** every path above was confirmed with `git ls-files` (22 of 22 key paths printed); none is a gitignored capability mirror.
**Pattern extraction date:** 2026-12-01

## Corrections and flags for the planner (measured while mapping)

1. **RESEARCH cites the wrong lines for the "absence is the next tick's evidence" sentence.** `20261127130000...sql:379-385` is the `prod_prober_cadence_check` body. The ops function's comment is lines 672-676 of the 242 file and the sentence itself lives in `20261020120000_ops_staleness_check.sql:70-71`. Gate S10's failure message repeats it (`test_ops_staleness_check.sql:704`).
2. **`fixtureSql` routing hazard has two concrete collisions** (run.mjs:1047 contact-write branch swallows the new observer statement; run.mjs:1063 per-key freshness branch swallows the new strategy statement). Branch order is the fix, and `greenSeamCalls` is the control (cron-obs 3 to 4, freshness 2 to 3).
3. **`freshness.mjs` `run()` early-returns three times** before any strategy read could run; the strategy step must be called outside those exits.
4. **`test_cron_router.py:8240-8245` asserts every heartbeat metadata value is numeric**; the new list-valued `non_ok_key_tags` breaks that assertion, and `_HEARTBEAT_KEYS` must gain both new keys.
5. **`_ScrubSink` (test_mt5_validation_liveness.py) has no `gte` and returns a single `newest` row**; the existing reader tests that name `_read_newest_scrub_row` (monkeypatch at line 1118) break when the function is replaced, and the "newer failed row" test's expected causes change to `<kind>:<tag>`.
6. **The scrub N3 fix lives in the cause string, not in `ops_alert.py`.** Window keying (`ops_alert.py:383-385`) and the Sentry credit rule (`ops_alert.py:543-583`) each independently swallow a second same-cause page, so a window bypass alone does not deliver it.
7. **`LEDGER_FANOUT_SQL` is pinned to never name `metadata`** (`prod-prober-wiring.test.ts:3240`). That pin covers only that constant; the new observer constant needs `metadata->>'delivery_cause'` inside a FILTER predicate with counts-only output and its own wiring pin if wanted.
8. **TODOS pointers to closed ids** exist only in `TODOS.md` and `analytics-service/tests/test_alert_path_handlers_log_at_error.py` (docstring lines 21-24 and `_PHASE_246_SCRUB_READER` lines 402-406). The sixth entry is the id-less bullet at `TODOS.md:1831` ("Match-engine cron health check missing").

## PATTERN MAPPING COMPLETE
