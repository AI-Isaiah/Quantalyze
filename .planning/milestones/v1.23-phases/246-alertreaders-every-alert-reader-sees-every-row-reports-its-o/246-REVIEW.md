---
phase: 246-alertreaders-every-alert-reader-sees-every-row-reports-its-o
reviewed: 2026-12-01T16:00:40Z
depth: deep
round: 3
round2_reviewed: 2026-12-02T00:00:00Z
round2_head: 45253d6c7
round2_findings:
  medium_new: 1
  low_new: 4
  round1_medium_plus_fixed: 10
round3_reviewed: 2026-12-02T00:00:00Z
round3_head: 94cbec112
round3_findings:
  medium_new: 0
  low_new: 4
  round2_medium_plus_fixed: 1
diff_base: 90f5c9ceb
files_reviewed: 41
files_reviewed_list:
  - .github/workflows/ci.yml
  - analytics-service/routers/cron.py
  - analytics-service/services/mt5_session_monitor.py
  - analytics-service/services/mt5_validation_liveness.py
  - analytics-service/services/ops_alert.py
  - analytics-service/tests/test_alert_path_handlers_log_at_error.py
  - analytics-service/tests/test_cron_router.py
  - analytics-service/tests/test_mt5_session_monitor.py
  - analytics-service/tests/test_mt5_validation_liveness.py
  - analytics-service/tests/test_ops_alert.py
  - analytics-service/tests/test_ops_staleness_parity.py
  - analytics-service/tests/test_prober_cadence_alert.py
  - docs/runbooks/match-engine.md
  - docs/runbooks/ops-staleness-go-live.md
  - scripts/mutation-floors.mjs
  - scripts/pg-lane/fixtures/34-fixture-pg-net-stand-in.sql
  - scripts/prod-prober/arms/cron-obs.mjs
  - scripts/prod-prober/arms/freshness.mjs
  - scripts/prod-prober/fixtures/cron-obs/ambiguous-window.json
  - scripts/prod-prober/fixtures/cron-obs/body-failed.json
  - scripts/prod-prober/fixtures/cron-obs/body-unreadable.json
  - scripts/prod-prober/fixtures/cron-obs/ledger-fanout-failed.json
  - scripts/prod-prober/fixtures/cron-obs/ledger-fanout-failure-rows.json
  - scripts/prod-prober/fixtures/cron-obs/ledger-fanout-stuck.json
  - scripts/prod-prober/fixtures/cron-obs/ledger-fanout-too-few-runs.json
  - scripts/prod-prober/fixtures/cron-obs/ok.json
  - scripts/prod-prober/fixtures/cron-obs/ops-staleness-absent.json
  - scripts/prod-prober/fixtures/cron-obs/ops-staleness-delivery-failed.json
  - scripts/prod-prober/fixtures/cron-obs/recent-run-pending.json
  - scripts/prod-prober/fixtures/freshness/strategy-trails-key.json
  - scripts/prod-prober/run.mjs
  - src/__tests__/drift-check-scripts.test.ts
  - src/__tests__/gate-family-meta.test.ts
  - src/__tests__/mutation-annotation-parser.test.ts
  - src/__tests__/mutation-runner-floors.test.ts
  - src/__tests__/outagealert-migration-schedules-nothing.test.ts
  - src/__tests__/prod-prober-wiring.test.ts
  - supabase/migrations/20261201120000_ops_staleness_delivery_and_episodes.sql
  - supabase/migrations/down/20261201120000-rollback.sql
  - supabase/schema/functions/ops_staleness_check.sql
  - supabase/tests/test_ops_staleness_check.sql
findings:
  critical: 1
  warning: 4
  info: 10
  total: 15
status: clean
---

# Phase 246: Code Review Report (round 1)

**Reviewed:** 2026-12-01T16:00:40Z
**Depth:** deep (cross-file: SQL caller -> route -> `ops_alert`, heartbeat writer -> SQL reader, scrub reader -> `ops_alert` window)
**Files Reviewed:** 39 (`git diff 90f5c9ceb..HEAD -- . ':!.planning'`)
**Status:** issues_found

Severity mapping: HIGH = Critical tier (`CR-`), MEDIUM = Warning tier (`WR-`), LOW and INFO = `IN-`.
Per the repo rule, LOW and INFO stay in this file and are not booked in `TODOS.md`.

## Summary

The delivery read itself is sound. A queued request is never counted as delivered: no response row
older than the 120 s grace is `no_response`, and that covers a stalled pg_net worker. Only five
response columns are selected. The allow-list, the four-character key trim and the URL-free RAISE
are unchanged. The rollback body is byte-equal to the fourth body of `20261127130000` (checked with
a script). `subjects` is bounded to 20 eight-hex tags on both sides of the route. The prober prints
only status tokens, counts and tags.

The defects are at the seams:

1. **CR-01 (HIGH).** Retiring the `two_consecutive_errors` leg also stops paging for a class of
   `error` heartbeats that are neither a run failure nor a per-key fault. Nothing records that loss.
2. **WR-01.** The writer's "every processed key non-ok" leg subtracts the skipped keys twice. On
   PROD that makes the leg dead code, and the tests encode the wrong shape.
3. **WR-02.** A request that is still pending is never judged by a later tick, so it can fail
   silently.
4. **WR-03.** "Delivered" means the route answered 200, not that a channel paged. Once-per-episode
   paging removed the hourly re-reading that `ops_alert` relies on to retry a page that no channel
   delivered.
5. **WR-04.** The scrub reader's `reader_failed` recovery can suppress the terminal's own recovery
   notice, and then the durable record is closed.

## Critical Issues

### CR-01: The retired leg also silences `error` heartbeats caused only by top-level `*_error` fields (HIGH)

**File:** `supabase/migrations/20261201120000_ops_staleness_delivery_and_episodes.sql:424-555`; `analytics-service/routers/cron.py:2149-2180`

**Issue:** Before this migration, any two consecutive `error` heartbeats paged `cron_sync / two_consecutive_errors`.
`_cron_sync_heartbeat_row` makes a row `error` for three reasons:
- an abort;
- a per-key non-ok counter;
- a non-empty top-level `*_error` field (`error_fields`, cron.py:2153-2161).

The response carries exactly three such fields: `strategy_cursor_lookup_error` (cron.py:2943),
`strategy_high_water_lookup_error` (:2948) and `trades_fetched_at_stamp_error` (:2959). Each was
added so that a degraded tick "does not look identical to a healthy one". The new SQL reads only
`metadata.run_failed` and `metadata.non_ok_key_tags`, and the writer derives neither of them from
`error_fields`:
- `run_failed` is `no_strategy_backed_keys`, `no_key_synced` or the arithmetic leg (cron.py:2175-2179);
- the tags come only from `_NON_OK_STATUSES` or `fetch_degraded`.

So a tick whose only fault is, say, a persistent `trades_fetched_at_stamp_error` writes `error`,
`run_failed: 0` and `non_ok_key_tags: []`. The new function pages nothing for it, on any number of
days. That is the stale-public-badge failure SC-4 of 167.1.2.2.2 exists to surface. Neither CONTEXT,
RESEARCH nor any plan names `error_fields` (measured: zero hits for `error_fields`, `stamp_error` and
`cursor_lookup_error` in RESEARCH and plans 01 and 07). Arm S5 pins "two plain error rows => zero
posts", which is right for rows written by the old writer. No arm covers a new-writer row that is
`error` only because of `error_fields`. Because PROD auto-applies on merge, this coverage loss would
reach PROD with PR-2.

**Fix:** The smallest change is in the writer. Treat a tick-wide `*_error` field as a run failure,
so the existing cohort episode pages it once and recovers once:
```python
metadata["run_failed"] = int(
    "no_strategy_backed_keys" in problems
    or "no_key_synced" in problems
    or every_processed_key_non_ok
    or bool(error_fields)
)
```
Then add a pytest case for a body with `trades_fetched_at_stamp_error` that asserts
`run_failed == 1`. If the founder prefers per-key framing for the stamp error, a narrower option is
to tag keys whose result carries `trades_fetched_at_stamp_error` in `_non_ok_key_tags`. In that
case, still set `run_failed` for the two lookup errors, which are tick-wide. Either way, record the
choice in CONTEXT.

## Warnings

### WR-01: `every_processed_key_non_ok` subtracts `skipped_no_strategy` twice, so the leg never fires on PROD (MEDIUM)

**File:** `analytics-service/routers/cron.py:2164-2174`; tests `analytics-service/tests/test_cron_router.py` (params `every-processed-key-non-ok`, `every-key-skipped-no-strategy`)

**Issue:** `total_keys` in the response is `len(keys)` measured after the strategy filter. At
cron.py:2357-2358, `skipped_no_strategy = sum(... not row["strategy_ids"])` and then
`keys = [row for row in keys if row["strategy_ids"]]`, so total_keys at :2922 already excludes the
skipped keys. The leg then demands `total_keys - skipped_n > 0`, which removes the skipped keys a
second time. The cron.py:2340-2353 comment records 4 strategy-backed keys on PROD and at least 5
skipped allocator-only keys, so `total_keys - skipped_n <= 0` and the leg is permanently false there.

The effect: a tick where every processed key fails (not an abort) writes `run_failed = 0`. The
cohort never opens and the keys are not frozen; the run is paged per key as `key_sync_failed`. The
claim in `_NON_OK_KEY_TAGS_CAP`'s docstring, "when every key fails the cohort level covers it", is
false beyond 20 keys.

The tests encode the wrong model. `{"total_keys": 4, "skipped_no_strategy": 1, ...3 results}`
assumes total includes the skipped keys. `{"total_keys": 4, "skipped_no_strategy": 4}` is a shape
the route cannot produce, because it returns `total_keys: 0` when every key is skipped (:2365-2373).

**Fix:**
```python
every_processed_key_non_ok = (
    total_keys is not None and total_keys > 0 and synced == 0 and deferred == 0
)
```
`SYNC_STATUS_SUMMARY_KEYS` partitions every status into `synced`, `deferred` and the six non-ok
buckets, so this is exactly the stated rule. Then fix the two fixtures to the real shape: total is
the processed count, and `skipped_no_strategy` is separate. Also add a case with
`total_keys=4, skipped_no_strategy=5, synced=0, deferred=0` that must give `run_failed == 1`.

### WR-02: A request still inside the grace is never judged by any later tick (MEDIUM)

**File:** `supabase/migrations/20261201120000_ops_staleness_delivery_and_episodes.sql:315, 326-332, 584, 794`; arm D5 in `supabase/tests/test_ops_staleness_check.sql:1243-1301`

**Issue:** Each tick reads only the immediately previous observer row's `posts`. A request whose
previous row is younger than `c_inflight_grace` is classified `pending`. It is then excluded from
`delivery_checked`, `delivery_failed` and `v_prev_failed`, and it is not copied into this tick's
`posts`, which start as `[]` and receive only this tick's own ids at :794. The next tick reads this
tick's row, so the pending request is never examined again.

Arm D5 pins exactly this as healthy: status `ok`, `delivery_failed` 0, `delivery_unknown` 0, cause
null. Its own RED-UNDER text names the trigger, "a manual call or a tick that lands just after the
previous one". The episode rule then treats that request as paged: "delivered or still pending"
(CONTEXT, Resolved after research). So if the pending post was a `cohort_outage` or `key_outage`
and it fails, the outage stays silent for the whole episode. This is the "queued pg_net request
fails silent" case the focus list rules out. On PROD's hourly cadence it needs an out-of-cadence
call, so it is unlikely, but it is unbounded once it happens.

**Fix:** Carry the pending entries forward so that the next tick judges them:
```sql
-- in the judged-CTE aggregate, also collect:
COALESCE(jsonb_agg(j.elem) FILTER (WHERE j.state = 'pending'), '[]'::jsonb) INTO ..., v_prev_pending
-- and seed this tick's posts with them:
v_posts_meta := v_prev_pending;   -- before the post block
```
Then make the early `RETURN 0` path write `posts = v_prev_pending` too, either in the INSERT or in
an UPDATE before the return. The next tick judges them against this row's later `completed_at`,
which errs toward `no_response`, never toward `unknown`. Extend D5 with a second call more than
120 s later that classifies the carried id.

### WR-03: "Delivered" is the route's unconditional 200, and once-per-episode removed the retry `ops_alert` relies on (MEDIUM)

**File:** `analytics-service/routers/cron.py:3122-3129, 3132-3163`; `analytics-service/services/ops_alert.py:398-436`; migration `:52-58`

**Issue:** `prober_cadence_alert` awaits `ops_alert.page(...)` but ignores the returned delivery
future, and always returns `{"acknowledged": True}` with 200. The SQL delivery check therefore reads
"the route received the POST" as `delivered`, and the episode counts as paged. When no channel takes
the page (Sentry gives no event id or the capture is inside the rule interval, and the email fails or
is unconfigured), `ops_alert._settle_window` releases the window and logs that "the next reading
retries". Before this phase that next reading was guaranteed: the old leg re-posted every hour while
the condition held. `run_failed`, `key_sync_failed` and both recovered causes are now posted once
per episode, so nothing ever retries a page that no channel delivered. The migration's
confirmed-delivery rule (header item 5) covers the pg_net hop only, not the hop the founder actually
receives.

**Fix:** Let the route report the outcome so that the existing SQL re-post rule covers it.
Minimal:
```python
delivery = await ops_alert.page(...)            # in _escalate_prober_cadence_gap, return it
...
if alert.event == "outage" and not await ops_alert.await_delivery(delivery):
    raise HTTPException(status_code=503, detail="page not delivered")
return {"acknowledged": True}
```
A 503 is `non_2xx`. The next tick re-posts the episode, and the prober shows
`cron-ops-staleness-delivery-failed`. A page suppressed by the window returns the holder's outcome
(True once it has been reported), so this does not cause re-page storms. `await_delivery` is bounded
at 15 s, well inside pg_net's 60 s timeout. The posts from `prod_prober_cadence_check` are read by
nobody, so a 503 there changes nothing. Add a route test where both channels fail and assert 503.

### WR-04: A `reader_failed` recovery suppresses the terminal's own recovery notice, and the durable record is then closed (MEDIUM)

**File:** `analytics-service/services/mt5_validation_liveness.py` (`_counted_scrub_read`, `_note_scrub_reader_success`, the batch loop in `read_unscrubbed_validation_terminal`); `analytics-service/services/ops_alert.py:377-382, 532-540`

**Issue:** `reader_failed` and the row pages share `_SCRUB_SOURCE`. `_counted_scrub_read` calls
`_note_scrub_reader_success()` before the batch is processed. When a `reader_failed` page is owed,
that call sends `recovered_from_reader_failed` first. If the same first good batch holds a `scrubbed`
row with an outstanding row outage, the row's recovered page goes through `_admit_through_window`.
That function admits one recovery per source per window "whatever cause it names", so the row's
notice is suppressed and `page` returns the holder's future, which is the reader recovery's
delivered outcome. `_close_after_recovered` then sees True and closes the durable `ops_alert_open`
record.

The founder was paged "failed:<tag>": a client login or deal history may still be on the terminal.
The only follow-up is "the scrub-row read succeeded again". The terminal's own recovery is never
announced, and the record that could resend it is gone. The trigger is a database blip of about 30
minutes (three failed reads) during an open scrub outage, which is the realistic overlap. The SQL
side already handles the same window rule with REFINE-GROUPED; the scrub reader does not.

**Fix:** Settle the reader's recovery after the batch, and drop its notice when the batch already
sent a row recovery. The row recovery implies the reader works again.
```python
batch = await asyncio.wait_for(_read_scrub_rows(), timeout=_READ_TIMEOUT_S)  # count failure as today
...loop...
await _note_scrub_reader_success(send_notice=not recovered)  # resets counters either way
```
Add a test: three failed reads, an outstanding row outage, then one good batch
`[scrubbed]`. Assert that the row's `recovered_from_<kind>:<tag>` page is admitted and the record is
closed only for it.

## Info

LOW and INFO survivors. They are not fixed and not booked, per the repo rule.

### IN-01: The cohort cannot re-post a failed outage while `v_c_open` is false but the episode is held (LOW)
**File:** migration `:466-468`. `v_post_cohort_out` requires `v_c_open`. If the newest heartbeat lacks `run_failed`, or a heartbeat with `run_failed = 0` is followed by a failing one within the hour, the episode is held (`v_n_cohort` true) but a lost cohort post is not re-posted.

### IN-02: Re-post state comes only from the immediately previous row (LOW)
**File:** migration `:424, 457-459, 501-506`. If the intervening tick was `heartbeat_stale` (episodes skipped), `check_unreadable` (`v_prev_failed` is empty) or older than the TTL (`unknown`), the failed episode post is never re-posted. The prober sees the `check_unreadable` row only within its 11 h window.

### IN-03: `keys_opened_at` is one timestamp for the whole key set (LOW)
**File:** migration `:540-553`. A key that opens while another key's episode is open inherits the earlier timestamp, so its recovered `gap_minutes` and `since` overstate its own episode.

### IN-04: Episode outage detail reuses prober-cadence wording (INFO)
**File:** `analytics-service/routers/cron.py` (the `else` branch of `_escalate_prober_cadence_gap`). `run_failed` and `key_sync_failed` pages read "last contact N min ago (ceiling 2 days)", which describes a heartbeat gap, not a key or run fault.

### IN-05: The route docstring still cites a nonexistent TODOS id (INFO)
**File:** `analytics-service/routers/cron.py:3157-3158`. It cites `TODOS.md [PROBER-ALERT-DELIVERY-UNVERIFIED-01]`. CONTEXT (Deferred) measured that this id has no TODOS entry.

### IN-06: The monitor's outer bound counts a failed read when the read succeeded (LOW)
**File:** `analytics-service/services/mt5_session_monitor.py:408-422`. The overrun can happen in the page or close phase after a successful read. Three such overruns in a row page `reader_failed` while reads are healthy.

### IN-07: The scrub cursor and the same-batch recovery have two edge losses (LOW)
**File:** `mt5_validation_liveness.py` `_read_scrub_rows`, batch loop. (a) A row committed after the cursor passed its earlier `completed_at` is never read (`>=` on writer time). (b) In an outage-then-`scrubbed` pair inside one batch, the open page is recorded only after the loop, so a recovered notice that fails to deliver has no durable record to retry from.

### IN-08: The non-ok key tag cap always picks the same 20 (INFO)
**File:** `cron.py` `_non_ok_key_tags`. The list is sorted by md5 before the cap, so beyond 20 non-ok keys the same 20 tags win every day and the rest are never paged per key. This is documented, but WR-01 removes the cohort fallback that the documentation relies on.

### IN-09: Two concurrent invocations double-post (INFO)
**File:** migration `:252-261`. Both read the same previous row and both judge and post. There is no advisory lock. Only an out-of-cadence call can trigger it.

### IN-10: The scrub test fake does not model PostgREST's timestamp text (INFO)
**File:** `analytics-service/tests/test_mt5_validation_liveness.py` `_ScrubSink.execute`. The fake parses with `fromisoformat`, while the reader drops ties by exact string equality with the stored text. The round trip of PostgREST's timestamp formatting is assumed, not tested.

## Verified, no finding

- **Delivery classification order** (:314-321). Unanswered and older than the grace is `no_response`. Older than the TTL is `unknown`. A 2xx with `timed_out` or `error_msg` set is `transport_error`. A pending pg_net queue is never counted as delivered.
- **Narrow handler** (:343). It names only `insufficient_privilege`, `undefined_table` and `invalid_schema_name`. It wraps the read only, never a post. The TTL cast is guarded by `data_exception`.
- **SECURITY DEFINER body.** The two-origin equality allow-list (:635), the four-character trim (:616) and the non-echoing RAISE text are byte-equal to 242. Owner-alone EXECUTE is restated and verified by `aclexplode`. `headers` and `content` are never selected.
- **Route contract.** `event` is a `Literal`, so a typo is a 422, which the SQL reads as `non_2xx`. `subjects` matches `^[0-9a-f]{8}$` and holds at most 20. The SQL sends `subjects` only when the list is non-empty, and every tag set is drawn from the regex-filtered `LIMIT 20` heartbeat tags.
- **Rollback.** Its body is byte-equal to the fourth body of `20261127130000` (scripted comparison). It has a catalogue-only precondition and a postcondition.
- **Prober.** `bodyStatus` prints only a `^[a-z_]{1,40}$` token. An unknown status, or a body it cannot parse, is a defect (`cron-body-unreadable`), not a pass. The ops-staleness read and the strategy read each turn a failed psql or a malformed row into a `measure-fail`, never a pass. An empty strategy scope, or one where nothing was judged, is also a `measure-fail`.
- **Match vocabulary.** It agrees with `routers/match.py`: `status` is the first key of every return, and the kill-switch states are `enabled`, `disabled` and `kill_switch_unavailable`.

---

_Reviewed: 2026-12-01T16:00:40Z_
_Reviewer: gsd-code-reviewer_
_Depth: deep_

## Silent-failure hunt, round 1 (pr-review-toolkit:silent-failure-hunter, 2026-12-01)

No CRITICAL or HIGH. New findings, none duplicating CR-01, WR-01..04 or IN-01..10:

### SFH-M1: A single failed run clears every open key episode and posts a false key recovery (MEDIUM, data-integrity of paging)
Migration `v_cleared := CASE WHEN v_hb_new_has ...` (around `:518`) needs only `non_ok_key_tags` to be an array, not `run_failed = 0`. The writer emits `run_failed: 1` with `non_ok_key_tags: []` on the `total_keys: 0` early return and on an all-deferred tick. With a key episode open and no cohort yet (needs two), every held tag clears and `recovered_from_key_sync_failed` posts on a tick that synced nothing. **Fix:** require `v_hb_new_ok` (explicit `run_failed = 0`) for a key clear; add an arm for `run_failed 1` + `[]` expecting no clear and no post.

### SFH-M2: The delivery read can kill the whole alarm and keep it dead (MEDIUM)
The narrow handler (`insufficient_privilege OR undefined_table OR invalid_schema_name`, around `:343`) runs before the observer INSERT and every post. Any other read error (for example `undefined_column` after a pg_net change, `invalid_text_representation`, `datatype_mismatch`) aborts the tick before its INSERT, and every later tick dies the same way, stopping `never_ran`, `heartbeat_stale` and backfill paging too. **Fix:** widen the read-only handler to those classes (or `OTHERS` scoped to the read) and write `check_unreadable`; update D8's twin.

### SFH-M3: `reader_failed` outage and recovered pages are credited without delivery proof (MEDIUM)
`mt5_validation_liveness.py`: `note_scrub_reader_failure` sets `reader_paged = True` after `ops_alert.page(...)` and ignores the returned delivery; `_note_scrub_reader_success` resets state before paging and ignores it too. When no channel takes the page (`ops_alert` releases the window), nothing re-sends: a flapping reader's second episode inside the Sentry credit interval is never paged, and a failed recovered notice is lost. **Fix:** keep the delivery; when it resolved False, clear `reader_paged` at the next failed read so the page re-sends; keep the recovered notice owed until its delivery resolves True.

### SFH-M4: The writer-to-SQL and SQL-to-prober vocabularies have no binding test (MEDIUM)
`run_failed`, `non_ok_key_tags` (written by `cron.py`, read by the migration), `delivery_cause` and its four values (written by the migration, read by `OPS_STALENESS_SQL` in `cron-obs.mjs`) are pinned only by each side's own fixtures. A rename keeps every gate green while cohort/key paging or the prober's delivery count goes silent forever. **Fix:** a pytest and a vitest that read the live migration (or snapshot) text and assert the exact literals against the writer's keys and the prober's SQL.

### SFH-M5: The two readers' producers log their own write failures at WARNING (MEDIUM, pre-existing)
`routers/cron.py` "the heartbeat row could not be recorded" and `services/mt5_terminal_scrub.py` "the scrub outcome could not be recorded" log at WARNING; a lost row is exactly the unseen row this phase is about. **Fix:** move those lines to ERROR.

### SFH LOW (recorded only, not fixed)
- L1 `delivery_unknown` has no reader. L2 the absence leg samples only 3 h. L3 two tests cannot fail (`test_a_missing_counter_never_makes_the_arithmetic_leg_true` passes `synced: 1`; the wiring CALIBRATION blocks assert an invented name is absent). L4 `bodyStatus` is not anchored when the body parses whole. L5 strategy freshness blind spots are only logged. L6 `key_sync_failed` has a constant cause. L7 ship order is procedural. L8 prober `measureFail` redaction covers only the literal pooler URL (pre-existing). L9 only the last scrub cause in a batch gets a recovered notice.

## Triage (orchestrator, round 1)
HIGH present (CR-01), so one topic-split fixer round fixes every MEDIUM+ with minimal fixes: CR-01, WR-01, WR-02, WR-03, WR-04, SFH-M1..M5. LOW and INFO are recorded here only.
- Fixer A (Python, PR-1 files): CR-01, WR-01, WR-03, WR-04, SFH-M3, SFH-M5, and the pytest half of SFH-M4.
- Fixer B (SQL, PR-2 files): WR-02, SFH-M1, SFH-M2, the vitest half of SFH-M4, then the snapshot and census moves.

## Fix log, round 1 (Fixer A)

Python and PR-1 files only (`analytics-service/`). One commit per finding. PROOF-01 for every
fix: the fix neutered (the pre-fix file restored from git, or a one-token rename for SFH-M4), the
named test RED, restored by `cp` from a byte backup under the session scratchpad
(`scratchpad/246/fixA/`) plus `cmp`, the named test GREEN. Verification ran in this worktree
(`quantalyze-246`) with the main checkout's analytics venv; the 11-file related set passed
(756 passed) and CI's `mypy --strict` command reported `no issues found in 150 source files`.

| finding | commit | status |
|---|---|---|
| CR-01 | `4de2c769b` | fixed: requires human verification (logic change) |
| WR-01 | `df4e67977` | fixed: requires human verification (logic change) |
| WR-03 | `c296e9b79` | fixed: requires human verification (behaviour change) |
| SFH-M3 | `a5250c906` | fixed: requires human verification (logic change) |
| WR-04 | `39253b231` | fixed: requires human verification (logic change) |
| SFH-M5 | `dd72e5a42` | fixed |
| SFH-M4 (pytest half) | `5988a353e` | fixed |

### CR-01 (`4de2c769b`)
`_cron_sync_heartbeat_row` adds `or bool(error_fields)` to `run_failed`, so a tick whose only fault
is a top-level `*_error` field reaches the cohort episode (page once, recover once).
Test: `tests/test_cron_router.py::TestCronSyncHeartbeat::test_a_tick_wide_error_field_alone_writes_run_failed`
(three params, one per `*_error` field). `test_extra_response_content_never_reaches_the_row`
encoded the old `run_failed: 0` for a body carrying `strategy_cursor_lookup_error` and now expects 1.
```
PROOF-01 neutered (`or bool(error_fields)` -> `or False`):
FAILED ...test_a_tick_wide_error_field_alone_writes_run_failed[strategy_cursor_lookup_error]
FAILED ...test_a_tick_wide_error_field_alone_writes_run_failed[strategy_high_water_lookup_error]
FAILED ...test_a_tick_wide_error_field_alone_writes_run_failed[trades_fetched_at_stamp_error]
3 failed, 200 deselected
restored: cp cron.cr01.py routers/cron.py ; cmp -> CMP_OK ; full tests/test_cron_router.py: 203 passed
```

### WR-01 (`df4e67977`)
`every_processed_key_non_ok` is now `total_keys is not None and total_keys > 0 and synced == 0 and
deferred == 0`; the `skipped_no_strategy` subtraction is gone because `total_keys` is already the
processed count. Fixtures fixed to producible shapes: the `total_keys: 4, skipped: 1, 3 results`
case is now `total_keys: 3`; the unproducible `total_keys: 4, skipped_no_strategy: 4` case is
replaced by PROD's shape `total_keys: 4, skipped_no_strategy: 5, synced 0, deferred 0, 4 failed`.
Test: `test_every_processed_key_non_ok_writes_run_failed[every-processed-key-non-ok-skipped-outnumber-processed]`.
```
PROOF-01 neutered (pre-fix cron.py from git):
FAILED ...test_every_processed_key_non_ok_writes_run_failed[every-processed-key-non-ok-skipped-outnumber-processed]
1 failed, 2 passed, 200 deselected
restored: cp cron.wr01.py routers/cron.py ; cmp -> CMP_OK ; 3 passed
```

### WR-03 (`c296e9b79`)
`_escalate_prober_cadence_gap` returns `ops_alert.page`'s delivery future; the route awaits
`ops_alert.await_delivery` and raises `HTTPException(503)` when no channel delivered, for BOTH events.
Bound: `await_delivery` waits at most `_DELIVERY_WAIT_S` = 15 s (`_OPS_ALERT_TIMEOUT_S` 10 + 5), far
inside the SQL caller's `timeout_milliseconds := 60000`; a new pin asserts it stays at or under 30 s.
Recovered semantics: a recovered page that no channel delivered also answers 503, so it reads
`non_2xx` in the next tick's delivery check and shows as `cron-ops-staleness-delivery-failed`; the
SQL still does not re-post a recovered notice ("a failed recovered post is not retried", migration
header item 5), so no storm. A page the window suppressed answers with the holder's outcome. The
reviewer's sketch 503'd only for `outage`; the choice to cover `recovered` too is Fixer A's, flagged
for the founder (reversible: add `alert.event == "outage" and` to the condition).
Tests: `test_prober_cadence_alert.py::test_a_page_no_channel_delivered_answers_503[outage|recovered]`,
`::test_the_delivery_wait_is_far_inside_the_sql_callers_timeout`. Four existing tests ran a real
SDK with no DSN and a stubbed email (no channel) and asserted 200; they now assert 503 where that is
the true outcome, and `test_null_gap_minutes...` uses a credited Sentry spy to keep its 200.
```
PROOF-01 neutered (pre-fix cron.py from git):
FAILED ...test_accepted_body_returns_200_and_logs_the_measurement
FAILED ...test_two_alerts_either_side_of_window_produce_two_escalations
FAILED ...test_a_page_no_channel_delivered_answers_503[outage]
FAILED ...test_a_page_no_channel_delivered_answers_503[recovered]
FAILED ...test_escalation_that_raises_does_not_change_response_or_propagate
5 failed, 18 deselected
restored: cp cron.wr03.py routers/cron.py ; cmp -> CMP_OK ; tests/test_prober_cadence_alert.py: 23 passed
```

### SFH-M3 (`a5250c906`)
`note_scrub_reader_failure` sets `reader_paged = await await_delivery(delivery)`, so an undelivered
`reader_failed` page is re-sent at the next failed read. `_note_scrub_reader_success` keeps the
episode owed (`reader_paged`, `reader_failed_since`) until the recovered notice's delivery resolves
True. The monitor's comment that the failure feed "returns at once" was corrected (the wait is at
most `_DELIVERY_WAIT_S`).
Tests: `test_mt5_validation_liveness.py::test_a_reader_failed_page_no_channel_took_is_sent_again_on_the_next_failed_read`,
`::test_a_reader_recovered_notice_no_channel_took_stays_owed_until_delivered`.
```
PROOF-01 neutered (pre-fix mt5_validation_liveness.py from git):
FAILED ...test_a_reader_failed_page_no_channel_took_is_sent_again_on_the_next_failed_read
FAILED ...test_a_reader_recovered_notice_no_channel_took_stays_owed_until_delivered
2 failed, 61 deselected
restored: cp liveness.m3.py services/mt5_validation_liveness.py ; cmp -> CMP_OK ; 2 passed
```

### WR-04 (`39253b231`)
`_counted_scrub_read` now only resets the failed-read count on a good read. The reader's recovery
is settled by `_note_scrub_reader_success(send_notice=...)` AFTER the batch and the restart check,
and its notice is dropped (the episode ends silently) when a row recovery went out this tick OR a
row page is still open. The second condition goes beyond the reviewer's same-batch case on purpose:
`ops_alert` admits one recovery per source per hour, so a reader notice sent while a row outage is
open would suppress that row's recovery on a later tick and close its durable record on the reader
notice's delivery, which is the same defect one tick later.
Test (real window, real Sentry credit logic):
`test_a_reader_failed_recovery_does_not_suppress_the_same_batch_row_recovery`.
```
PROOF-01 neutered (pre-fix mt5_validation_liveness.py from git):
AssertionError: [('outage', 'failed:7c92cf1e'), ('outage', 'reader_failed'), ('recovered', 'recovered_from_reader_failed')]
FAILED ...test_a_reader_failed_recovery_does_not_suppress_the_same_batch_row_recovery  (1 failed, 63 deselected)
restored: cp liveness.wr04.py services/mt5_validation_liveness.py ; cmp -> CMP_OK ; 1 passed
```

### SFH-M5 (`dd72e5a42`)
`routers/cron.py` `_record_cron_sync_run` ("the heartbeat row could not be recorded") and
`services/mt5_terminal_scrub.py` `record_mt5_terminal_scrub` ("the scrub outcome could not be
recorded", both the described and the undescribed arm) log at ERROR. The AST pin's `_TARGETS` was
not widened. Tests: `test_cron_router.py::TestCronSyncHeartbeat::test_a_heartbeat_row_that_could_not_be_recorded_logs_at_error`,
`test_mt5_terminal_scrub.py::test_a_scrub_outcome_that_could_not_be_recorded_logs_at_error`.
```
PROOF-01 neutered (pre-fix cron.py and mt5_terminal_scrub.py from git):
FAILED ...TestCronSyncHeartbeat::test_a_heartbeat_row_that_could_not_be_recorded_logs_at_error
FAILED ...test_a_scrub_outcome_that_could_not_be_recorded_logs_at_error
2 failed, 254 deselected
restored: cp cron.m5.py / scrub.m5.py ; cmp both -> CMP_OK ; 2 passed
```

### SFH-M4, pytest half (`5988a353e`)
`test_ops_staleness_parity.py::test_the_heartbeat_keys_the_writer_emits_are_the_keys_the_live_reader_reads`
runs `_cron_sync_heartbeat_row`, takes the derived keys the writer actually emitted
(`_CRON_SYNC_DERIVED_KEYS` intersected with the row's metadata, not a restated list) and asserts each
is read as `metadata -> '<key>'` in the newest migration that defines the function, through the
file's existing `_migration_text()` helper. The vitest half and `delivery_cause` side stay with Fixer B.
```
PROOF-01 neutered (sed run_failed -> run_failed_x in routers/cron.py):
AssertionError: the writer emits metadata key 'run_failed_x' but the live ops_staleness_check migration never reads it
FAILED ...test_the_heartbeat_keys_the_writer_emits_are_the_keys_the_live_reader_reads  (1 failed, 8 passed)
restored: cp cron.m4.py routers/cron.py ; cmp -> CMP_OK ; 9 passed
```

### Not fixed
Nothing in scope was left unfixed. LOW and INFO items (IN-01..IN-10, SFH L1..L9) were not touched.
Fixer B's items (WR-02, SFH-M1, SFH-M2, the vitest half of SFH-M4, snapshot and census moves) are
outside this log.

## Fix log, round 1 (Fixer B)

SQL and prober (PR-2) files only; nothing under `analytics-service/` was touched. One commit per
finding, a census commit, and one ordering follow-up. PROOF-01 for every SQL change: the fix
neutered in the tree by `sed`, the lane run of the gate RED naming the arm, restored by `cp` from a
byte backup (`scratchpad/246/fixB/`) plus `cmp` (`CMP_OK`), the lane run GREEN. Every run was on the
local pg-lane; no database, linked CLI or Docker was used. After each SQL change
`supabase/schema/functions/ops_staleness_check.sql` was regenerated with `npm run schema:functions`
and committed with it.

| finding | commit | arm and twin | status |
|---|---|---|---|
| SFH-M1 | `78e5cfd04` | new arm E12; twin E12 reverts the condition; E7's twin re-pointed at the widened condition | fixed: requires human verification (logic change) |
| SFH-M2 | `00f827842` | new arm D10 (a renamed response column, undefined_column); D8's twin find text updated | fixed: requires human verification (logic change) |
| WR-02 | `ae5c61289`, `58ae25490` | new arm D9 (two calls); twin turns the pending aggregate into `FILTER (WHERE FALSE)` | fixed: requires human verification (logic change) |
| SFH-M4 (vitest half) | `032a044b7` | no arm; two tests in `prod-prober-wiring.test.ts` | fixed |
| census | `6c1accc8a` | ARMS_FLOOR 1147 -> 1150, sql-tests row 35 -> 38, sum 637 -> 640 | done |
| WR-03 check | none | no change needed, see below | verified |

### SFH-M1 (`78e5cfd04`)
`v_cleared := CASE WHEN v_hb_new_has AND v_hb_new_ok`: a key episode clears only on an explicit
`run_failed = 0`. A `run_failed 1` heartbeat with `non_ok_key_tags []` clears nothing and posts nothing.
```
PROOF-01 neutered (AND v_hb_new_ok removed):
TEST FAILED (E12): a failed newest heartbeat (run_failed 1, empty non_ok_key_tags) beside an open key episode produced 1 post(s) and return value 1, expected ZERO and 0 — only an explicit run_failed 0 clears a key.   exit=3
restored: cp mig.m1.sql ; cmp -> CMP_OK ; ALL 36 ARMS EXECUTED (...E12,G1) exit=0
runner twin: arm E12  exit 3  RED (identity ok)
```

### SFH-M2 (`00f827842`)
The delivery read's handler now names `undefined_column`, `invalid_text_representation` and
`datatype_mismatch` as well, and still wraps the read-only block alone; it writes `check_unreadable`.
D8's twin find text moved to the new handler line.
```
PROOF-01 neutered (handler narrowed back to the three original classes):
TEST FAILED (D10): ops_staleness_check() RAISED when a column of net._http_response could not be read: column n.error_msg does not exist. ...   exit=3
restored: cp mig.m2.sql ; cmp -> CMP_OK ; ALL 37 ARMS EXECUTED (...D8,D10,E1...) exit=0
runner twins: arm D8  exit 3  RED (identity ok) ; arm D10  exit 3  RED (identity ok)
```

### WR-02 (`ae5c61289`, `58ae25490`)
The `judged` aggregate also collects the `pending` entries into `v_posts_meta`; the observer INSERT
writes `'posts', v_posts_meta` (so the RETURN 0 path carries them) and the final UPDATE appends this
tick's own ids. Arm D9: a cohort_outage post 30 s old with no response row; the first call posts
nothing and its row carries the entry; the row is then moved an hour into the past and the second call
judges it `no_response` and re-sends the outage.
```
PROOF-01 neutered (FILTER (WHERE j.state = 'pending') -> FILTER (WHERE FALSE)):
TEST FAILED (D9): the first call wrote posts [], expected the pending cohort_outage entry (id 7000009) carried forward so the next tick judges it.   exit=3
restored: cp mig.m3.sql ; cmp -> CMP_OK ; ALL 38 ARMS EXECUTED exit=0
runner twins: arm D9  exit 3  RED (identity ok) ; arm D5  exit 3  RED (identity ok)
```
The first full runner run found `wrong-first-failure` for E1 and E9 ("first failure was D9"): D9 ran
before them and its cohort scenario trips their twins. `58ae25490` moves D9 after E12. The narrowed
file run then read `sections 38 / judged 38 / annotated 38 / waived 0 / biting 38`.

### SFH-M4, vitest half (`032a044b7`)
`prod-prober-wiring.test.ts`, in the ops_staleness_check observer describe: reads the newest migration
that defines the function (comment-stripped), derives the values assigned to `v_del_cause` from that
text (the CASE branches and the handler; 4 expected), asserts the key `'delivery_cause'` is written
from `v_del_cause`, and that `OPS_STALENESS_SQL` (imported) reads `metadata->>'delivery_cause'` and
quotes each derived value. A CALIBRATION test renames the key and a cause on either side and requires
the predicate to flip.
```
PROOF-01 neutered (migration: 'delivery_cause' -> 'delivery_cause_x'):
+ "the migration no longer writes the key 'delivery_cause' from v_del_cause"   (2 failed)
restored: cp mig.m4.sql ; cmp -> CMP_OK
PROOF-01 neutered (cron-obs.mjs: 'no_response' -> 'no_response_x' in the IN list):
+ "OPS_STALENESS_SQL never quotes the delivery cause 'no_response' the migration writes"   (2 failed)
restored: cp cronobs.m4.mjs ; cmp -> CMP_OK ; 6 passed
```

### WR-03: checked, no migration change and no new arm
Fixer A's route answers 503 when no channel delivered, for both outage and recovered. pg_net records
that as `status_code 503`, and the classification (`status_code IS NOT NULL AND NOT BETWEEN 200 AND
299` -> `non_2xx`) is code-agnostic, so a 503 reads `non_2xx`. For an outage: a key outage is re-posted
next tick through `v_failed_subj` (arm E8, answered 401, same class), a cohort outage through
`v_prev_cohort_failed` (arm E9), and a stale heartbeat or backfill post is posted again every tick while
the cause holds. A recovered post is not re-posted, by design (migration header item 5), and shows as
`cron-ops-staleness-delivery-failed`. Existing arms cover non_2xx re-post, so none was added.

### Census (`6c1accc8a`), each value read off its instrument
- `ARMS_FLOOR` 1147 -> 1150: `--parse-only` `arms: 0/1150/0`, `coverage: files 102/129`; confirmed by the full run (`biting: 1150`).
- gate-family-meta key, mutation-annotation-parser `armsSeen` 1150, `stepsSeen` and `needles.length` 1289 (failing assertions `expected 1289 to be 1286`), mutation-runner-floors `totalAnchored` 1150, synthetic FULL log (arms, biting, lane-invocations, the mean line, offsets 1149 and 1151) and its per-file row 38 (the `--file` run's own line).
- ci.yml sql-tests ops row 35 -> 38 and `ARMS_FLOOR=` 637 -> 640 (the contract test's failing pair `expected 640 to be 637`), drift-check-scripts pin 640. `SENTINEL_FLOOR` stays 41, `FILES_FLOOR` 102, `WAIVED_CEILING` 0.

### Verification
- Rollback: the base gate (origin/main, 16 arms) with the migration applied and then the rollback: `ALL 16 ARMS EXECUTED`, exit 0; the same without the rollback: `TEST FAILED (S4)`, exit 3. The rollback body is byte-equal to the fourth body of `20261127130000` (script: `True`). It was not edited; its precondition keys on `c_inflight_grace`, which the function still carries.
- Final full runner on the clean tree (HEAD `58ae25490`, nothing edited during the run), exit 0, ran on the local machine in this worktree:
```
scope: FULL 102/102 annotated files
coverage: files 102/129
arms: 1150/1150/0   (executed/annotated/waived)
biting: 1150
lane-invocations: 1150
  file test_ops_staleness_check.sql: sections 38 / judged 38 / annotated 38 / waived 0 / biting 38
per-arm lane time: mean 3.1s over 1150 arm run(s)
✅ No defects. Every annotated arm bit its own arm first.
exit=0
```
All 1150 `arm` lines read `RED (identity ok)`. An earlier full run (before `58ae25490`) exited 1 on E1 and E9 as described and on `B5e` in `test_bridge_outcome_deltas_derived.sql`, which was a flake from a machine stall (mean lane time 214 s); that file's narrowed run reads `arms: 33/33/0`, B5e `RED (identity ok)`, and the clean full run above has no defect.
- Census vitest set (gate-family-meta, mutation-runner-floors, mutation-annotation-parser, ci-anti-skip-gate contract, drift-check-scripts, outagealert-migration-schedules-nothing, prod-prober-wiring): `Test Files  7 passed (7)`, `Tests  1400 passed (1400)`.
- `node scripts/prod-prober/run.mjs --self-test`: `SELF-TEST PASSED: 131/131 scenarios`. `lint-sql-gates` run: `0 finding(s), 0 measure-fail(s)`, self-test `7 rules, red+green each`. `lint-migration-data-dependence`: `83 refusal(s), 83 allowlisted, 0 NEW`, self-test OK. `lint-app-guc`: `findings 0`, self-test OK. `npm run schema:functions:check`: snapshot current.

### Not fixed
Nothing in scope was left unfixed. LOW and INFO items were not touched. The VAC-04 `prod-body-ack`
hash is the baseline's `live` column and does not depend on the body, so it did not move.

## Re-review, round 2 (gsd-code-reviewer, 2026-12-02)

**Scope:** `git diff 39c27b879..HEAD -- . ':!.planning'` at HEAD `45253d6c7`: 19 files, the 15 fix and
census commits from both fix logs. **Depth:** deep. The route, `ops_alert`'s window and credit rules,
the MT5 monitor tick, the migration's delivery, episode and post blocks, and the prober's reader were
traced end to end.

**Re-measured at HEAD, not taken from the fix logs:**
- The related pytest set (`test_prober_cadence_alert`, `test_mt5_validation_liveness`,
  `test_ops_staleness_parity`, `test_cron_router`, `test_mt5_terminal_scrub`,
  `test_mt5_session_monitor`): `431 passed`.
- The vitest census and prober set (`prod-prober-wiring`, `gate-family-meta`,
  `mutation-runner-floors`, `drift-check-scripts`, `mutation-annotation-parser`): `5 passed (5)`,
  `1357 passed`.
- `run.mjs --self-test`: `131/131`. `schema:functions:check`: `snapshot is current (148 functions)`.
- The SQL lane was NOT re-run in this round. For D9, D10 and E12, the RED-UNDER twins and Fixer B's
  runner log (`biting: 1150`, all `RED (identity ok)`) are what this review relies on.

**Verdict: one new MEDIUM (R2-M1), so the status stays `issues_found`.** Every round-1 MEDIUM+ item is
fixed, and each has a test that can fail. R2-M1 is new. Fixer A's WR-03 fix introduced it, so the
WR-03 verdict below is "fixed, with a new MEDIUM".

### Per-finding verdicts

| finding | verdict | evidence |
|---|---|---|
| CR-01 | **fixed** | `cron.py` `run_failed` now includes `or bool(error_fields)`. The three-param test went RED when neutered (fix log). The breadth of the fix is recorded as R2-L2. |
| WR-01 | **fixed** | The `skipped_no_strategy` subtraction is gone. The leg is now `total_keys > 0 and synced == 0 and deferred == 0`, and a missing counter still makes it false. The fixtures now use shapes the route can produce, and the PROD-shape case went RED pre-fix. |
| WR-02 | **fixed** | The `judged` aggregate collects `pending` into `v_posts_meta`. The INSERT writes it, so the `RETURN 0` path carries it, and the foot UPDATE appends to it. A carried id is judged against the carrying row's `completed_at`, which errs toward `no_response`. A re-post needs the episode to still be open (`v_c_open` / `v_open_tags`), so a late failure of a request whose episode already closed re-sends nothing. D9's twin turns the aggregate into `FILTER (WHERE FALSE)` and goes RED. |
| WR-03 | **fixed, with a new MEDIUM (R2-M1)** | The route awaits `await_delivery` and answers 503 when no channel took the page. The 503 test fails pre-fix. The 15 s wait is far inside the caller's 60 s. See R2-M1 for the false 503 this introduces. |
| WR-04 | **fixed** (in-process path) | `_counted_scrub_read` only resets the count. The reader notice goes after the batch, gated by `send_notice=not recovered and state.outstanding_cause is None` (`mt5_validation_liveness.py:828`). The real-window test fails pre-fix. A narrower residual on the restart path is recorded as R2-L1. |
| SFH-M1 | **fixed** | `v_cleared := CASE WHEN v_hb_new_has AND v_hb_new_ok`. E12 and its twin go RED. Interplay checked: with CR-01, any tick carrying a `*_error` field is `run_failed 1` and clears nothing, which is SFH-M1's own intent ("a failed run is no evidence a key recovered"). A cohort recovery (`run_failed 0`) still folds the cleared keys into its single recovered post. |
| SFH-M2 | **fixed** | The handler adds `undefined_column`, `invalid_text_representation` and `datatype_mismatch`, and still wraps the read alone. The `id` cast is regex-bounded to 18 digits, so `numeric_value_out_of_range` cannot arise. D10 goes RED narrowed, and D8's twin was re-pointed. |
| SFH-M3 | **fixed** | `reader_paged = await await_delivery(delivery)`. The recovered notice stays owed until its delivery resolves True. Both tests fail pre-fix. The window is released on non-delivery (`_settle_window`), so a re-send is admitted rather than suppressed onto a False holder. |
| SFH-M4 | **fixed** (both halves) | pytest: the writer is run and each derived key must appear as `metadata -> '<key>'` in the live migration. The test is RED under a rename and cannot pass vacuously, because it first asserts that the writer emits every derived key. vitest: the `v_del_cause` values are derived from the migration text and each must be quoted in `OPS_STALENESS_SQL`, with a CALIBRATION flip. |
| SFH-M5 | **fixed** | Both producer lines are at ERROR, each with a test that fails pre-fix. |

### Fixer A's two judgement calls

**1. A 503 for `recovered` too: agreed, on the merits.** The SQL never re-posts a recovered notice
(migration header item 5), so a 503 there cannot loop or storm. What it buys is visibility: a recovered
notice that reached no channel now shows in `delivery_failed` and as `cron-ops-staleness-delivery-failed`.
That is this phase's goal ("reports its own outcome"). Answering 200 would recreate the "the route
received it" = "delivered" conflation WR-03 removed. The per-source recovery window suppresses a repeat
inside 3600 s and hands back the holder's outcome, which is True once that holder was delivered, so
recovered posts do not hit R2-M1's collision except in the [3600, 3720) s band. That band is rare for
once-per-episode posts.

**2. Dropping the reader notice while a row outage is open: agreed, on the merits.** Deferring would
end the same way. The reader episode can only be closed by a later tick, and whichever tick sends the
row's own recovery passes `send_notice=False` (because `recovered` is True). So "defer" turns into
"drop" at exactly the moment a deferred notice could first go out. Sending the notice early would take
the one recovery `ops_alert` admits per source per window, suppress the row's recovery, and close its
durable record on the reader notice's delivery. That is WR-04 again, one tick later, as Fixer A says.
The cost: the founder's `reader_failed` page never receives its own "cleared" line, so the row page,
or its recovery, is the only evidence that the reader works again. That is information loss on a meta
alert, never an unpaged terminal outage. It is accepted, and no item is booked for it.

### Focus checks

- **The 503 path and `prod_prober_cadence_check`.** Its cron is at `:20`. `ops_staleness_check` runs at
  `:40` and `match_engine_cron` at `:00` (`cron-manifest.json`). So neither caller's response rows can
  land in cron-obs's time-only `[start, start+90s]` match-engine join, and a 503 there cannot be misread
  as a match-engine `cron-non-2xx`. Its posts use `timeout_milliseconds := 60000`
  (`20261127130000:691,710`), which is above the 15 s wait. Nothing reads its responses, so the 503s it
  now gets during a sustained gap (the R2-M1 class, `source=prod_prober`) are unobserved. They change
  no paging.
- **The 15 s delivery wait inside the MT5 tick.** `READ_TICK_BOUND_S = _READ_TIMEOUT_S + _OPEN_PAGE_TIMEOUT_S + _DELIVERY_WAIT_S + _OPEN_PAGE_TIMEOUT_S` already holds ONE delivery wait. Every success path does at most one:
  - a row recovery is read, page, wait and close;
  - a restart recovery is read, open-page read, wait and close (exactly the bound);
  - the reader notice is read, optional open-page read and wait.

  The row recovery and the reader notice are mutually exclusive through `send_notice`. The failure
  path is the 5 s read timeout plus the 15 s wait, which is under the bound. One gap: the monitor's
  timeout arm (`mt5_session_monitor.py:423`) calls `note_scrub_reader_failure()` outside any
  `wait_for`, and that call can now wait up to `_DELIVERY_WAIT_S`. Recorded as R2-L3.
- **The WR-02 pending carry.** Verified correct (see the table). A `check_unreadable` tick drops the
  carried entries along with every other previous id, which is the IN-02 class already recorded.
- **The key-clear condition.** Verified correct (SFH-M1 row).

### New MEDIUM

#### R2-M1: At the hourly cadence, a sustained `heartbeat_stale`, `never_ran` or `backfill_*` incident gets a false 503 on repeat posts, so the prober raises `cron-ops-staleness-delivery-failed` for an alert that reached the founder (MEDIUM, alert integrity)

**File:** `analytics-service/routers/cron.py:3169-3176` (the new 503), together with
`analytics-service/services/ops_alert.py:384` (outage window `OPS_ALERT_WINDOW_S` = 3600) and `:545`
(`inside_rule_interval`, `SENTRY_RULE_ACTION_INTERVAL_S` 3600 + `_SENTRY_CREDIT_MARGIN_S` 120);
consumer: `scripts/prod-prober/arms/cron-obs.mjs:364` (the remedy text).

**Evidence:**
- `ops_staleness_check` re-posts `sync_stale` and `backfill` on every hourly tick while the cause holds
  (migration `:665-702`), always with the same `(source, cause, event)` key.
- The window suppresses a repeat only while `now - last < 3600`, but a capture is credited only once
  `now - credited_at >= 3720`. A pg_cron tick an hour later lands at 3600 s ± a second or two, which is
  either just under the window (suppressed, 200 from the holder) or inside [3600, 3720). In that band
  the page is admitted, Sentry is not credited, and with the founder email unconfigured (D-15: Sentry is
  the only live channel) the outcome is False. The window is released and the route now answers
  **503**.
- The repo's own test pins this. `test_two_alerts_either_side_of_window_produce_two_escalations`
  (`test_prober_cadence_alert.py:299-305`) advances `WINDOW + 1` with a credited Sentry spy, and Fixer A
  changed its assertion to `r2.status_code == 503`.
- Scratch reproduction: hourly `cron_sync/heartbeat_stale` posts, real (unconfigured) email path, Sentry
  returning an event id, jitter `[0, +1.5, -0.8, +0.9, +1.2, -0.4]` s. Result:
  `statuses per hourly tick: [200, 503, 200, 503, 200, 200]`.
- The next tick classifies each 503 as `non_2xx`. That makes the observer row `error`, `delivery=non_2xx`,
  and the prober raises `cron-ops-staleness-delivery-failed`, visible for 11 h. Its remedy says the alert
  "may never have reached the analytics route" and points the operator at the function owner's SELECT
  on `net._http_response`. In fact the route was reached, the founder was paged at the incident's first
  credited capture, and at T0+3601 s the real Sentry rule's 60-minute action interval has most likely
  elapsed anyway (the 120 s margin is the conservative part).
- In any multi-hour stale or backfill incident, the prober's delivery leg therefore reads red almost
  continuously, for a cause it misnames. A real delivery failure (for example a 401 from a rotated key)
  during the same incident is indistinguishable from it. No page is lost; the harm is a wrong alarm on
  the paging path's own observability.
- Before WR-03 the route answered 200 here, so this is new. The condition is present on PROD for as
  long as the founder email stays unconfigured.

**Minimal fix:** make a repeat outage of the SAME open window key stay suppressed until the credit horizon
has passed, so the hourly repeat either rides the holder's delivered outcome or is credited. In
`_admit_through_window`'s outage branch:
```python
horizon = max(OPS_ALERT_WINDOW_S, SENTRY_RULE_ACTION_INTERVAL_S + _SENTRY_CREDIT_MARGIN_S)
if last is not None and (now - last) < horizon:
    return False, key
```
A re-opened incident is unaffected, because a recovery drops the outage entries first. It is still
admitted inside the interval, answers 503 and retries until credited, which is the case the 503 exists
for. Then:
- move `test_two_alerts_either_side_of_window_produce_two_escalations` past the horizon;
- add a route test: a credited outage, then the same post at `WINDOW + 1`, which must answer 200 with
  no second capture;
- extend the `cron-ops-staleness-delivery-failed` remedy so a 503 reads as "the route was reached and
  no channel took the page", not as a pg_net or grant fault.

An alternative that leaves D-05's 60-minute window alone: in `page`, when the only reason for not
crediting is `inside_rule_interval` and the key's previous window entry expired naturally (it was not
dropped by a recovery or a release), resolve the outcome True, because the incident is continuous and
was already credited.

### New LOW (recorded only, per the repo rule)

- **R2-L1: a WR-04 residual on the restart path.** `send_notice` ignores a durable open record from the
  previous process that has not been restart-checked yet (`state.restart_checked` False,
  `outstanding_cause` None: the outage row is older than the 2 h cold lookback). Suppose a reader blip of
  three failed reads sends `recovered_from_reader_failed`, and a `scrubbed` row then arrives within the
  hour. The restart recovery is suppressed by the per-source recovery window, `page` hands back the
  reader notice's True, and `_close_after_recovered` closes the previous incident's record without its
  notice ever going out. This needs a redeploy during an open scrub outage, a 30-minute reader blip and
  a scrubbed row inside one hour.
- **R2-L2: CR-01's breadth.** The top-level `trades_fetched_at_stamp_error` is set when ANY one key's
  stamp raised (`cron.py` `stamp_errors`, about `:2959-2965`). With `or bool(error_fields)`, one key's
  persistent stamp error opens the cohort after two daily ticks. That freezes per-key paging for every
  other key while it lasts: delayed, not lost, because a persistent key fault opens on the recovery
  tick. Round 1 offered this option, but asked for the choice to be recorded in CONTEXT, and
  `246-CONTEXT.md` has no hit for `error_fields` or CR-01.
- **R2-L3: the documented tick-stretch bound no longer holds in the timeout arm.** The module docstring
  of `mt5_validation_liveness.py` (CADENCE, about `:45-48`) says the two calls stretch a tick by at most
  `PROBE_TICK_BOUND_S + READ_TICK_BOUND_S`. The read-bound timeout arm's `note_scrub_reader_failure()`
  (`mt5_session_monitor.py:423`) now awaits up to `_DELIVERY_WAIT_S` on top of that, outside any
  `wait_for`. That is 15 s against a 600 s default interval, so it is harmless, but the stated bound is
  wrong.
- **R2-L4: each 503 also becomes a Sentry "HTTPException 503" event.** `sentry_init.py:423` registers
  `StarletteIntegration()` / `FastApiIntegration()` with the default `failed_request_status_codes`
  (500-599), so every undelivered page also opens or extends a generic 5xx issue. Headers are scrubbed
  (`x-service-key` is in the deny-list at `sentry_init.py:86`). It is noise beside the page's own issue,
  never a leak.

---

_Re-reviewed: 2026-12-02_
_Reviewer: gsd-code-reviewer (round 2)_
_Depth: deep_

## Fix log, round 2

**Fixer:** gsd-code-fixer (round 2), 2026-12-02. **Scope:** R2-M1 only; R2-L1 to R2-L4 stay recorded, not fixed.
**Commit:** `1d92a012e` (one atomic commit, explicit `git add` of four files). No database, no Railway
variable, no push.

### R2-M1: fixed

- `analytics-service/services/ops_alert.py`: new `_OUTAGE_REPEAT_HORIZON_S =
  max(OPS_ALERT_WINDOW_S, SENTRY_RULE_ACTION_INTERVAL_S + _SENTRY_CREDIT_MARGIN_S)` (3720 s). The outage
  branch of `_admit_through_window` suppresses a repeat of the same `(source, cause, event)` key until
  that horizon. The recovered branch keeps `OPS_ALERT_WINDOW_S` (a recovery posts once per episode and
  never repeats, so Phase 245's per-source recovery window and credit semantics are untouched). The
  credit rule (`inside_rule_interval`) is unchanged. It still governs a page admitted for a
  different reason, such as a window released after a non-delivery.
- Consequence, accepted: a sustained outage re-pages every two hourly ticks (the repeat at 3600 s
  rides the holder's delivered outcome and answers 200; the one at 7200 s is credited), not every tick.
  A page that reached no channel releases its window, so a real failure still retries and still 503s.
- `scripts/prod-prober/arms/cron-obs.mjs`: the `cron-ops-staleness-delivery-failed` remedy no longer says
  the alert "may never have reached the analytics route". It now says the alert may not have reached a
  human, and reads a non_2xx with status 503 as "the route WAS reached and no channel took the page",
  separate from 401/403 (key), 422 (body) and transport_error/no_response (never answered).

### Phase 245 and 246 tests that depended on the window (kept truthful, none weakened)

- `test_ops_alert.py`: four tests advanced `OPS_ALERT_WINDOW_S + 1` to force a second outage page
  (`test_the_page_returns_once_the_window_has_fully_expired`, renamed `..._repeat_horizon_has_passed`;
  `test_the_capture_is_grouped_by_key_not_by_its_varying_text`; the allow-listed origin test; the
  service-key-only-in-the-header test, which would otherwise have stopped sending a second page and
  proved less). Each now advances `_OUTAGE_REPEAT_HORIZON_S + 1`, so each still sends the second page.
- `test_a_repage_an_epsilon_after_the_interval_...`: its premise (a re-page at stamp + interval +
  epsilon) cannot occur any more, because the window holds the repeat through the margin. It now
  asserts the stronger fact: no second capture at t0 + interval + 5 or at t0 + interval + margin - 1,
  and a credited second capture at t0 + interval + margin.
- `test_prober_cadence_alert.py::test_two_alerts_either_side_of_window_...`: moved past the horizon;
  the second post is now credited and answers 200 (it previously pinned the false 503).
- Checked and unchanged (passing): `test_ops_alert_open.py`, `test_mt5_outage_alert.py`,
  `test_mt5_relaunch_debt_alert.py`, `test_readmit_ceiling_alert.py`,
  `test_alert_path_handlers_log_at_error.py`, `test_mt5_validation_liveness.py`,
  `test_mt5_derive_branch.py`, `test_cron_router.py`, `test_ops_staleness_parity.py`,
  `test_mt5_session_monitor.py`, `test_mt5_terminal_scrub.py`.

### New tests

- `test_ops_alert.py::test_a_repeat_of_the_same_outage_stays_suppressed_until_the_credit_horizon`
  (t0 + 3601 and t0 + 3719: delivered True, one capture; t0 + 3720: second, credited capture).
- `test_prober_cadence_alert.py::test_the_hourly_repeat_of_a_credited_outage_answers_200_not_a_false_503`
  (route: post, same post at WINDOW + 1 answers 200 with no second capture, then past the horizon 200
  with the second capture).
- `test_prober_cadence_alert.py::test_a_repeat_after_the_window_still_answers_503_when_nothing_delivers`
  (no event id, no email: 503 at the first post and at WINDOW + 1). It also passes pre-fix by design:
  it is the guard that holding a repeat never turns a real failure into a 200.

### Verification (run in the worktree, interpreter: the main checkout's analytics-service venv)

- PROOF-01. Neutered the fix (the admission comparison back to `OPS_ALERT_WINDOW_S`, constant kept so the
  tests fail on behaviour, not on a missing name), from a byte backup in
  `<scratchpad>/246/fix2/`:
  ```
  FAILED tests/test_ops_alert.py::test_a_repeat_of_the_same_outage_stays_suppressed_until_the_credit_horizon
  FAILED tests/test_ops_alert.py::test_a_repage_an_epsilon_after_the_interval_is_not_credited_until_the_margin_passes
  FAILED tests/test_prober_cadence_alert.py::test_the_hourly_repeat_of_a_credited_outage_answers_200_not_a_false_503
  3 failed, 90 passed
  ```
  Restored with `cp ops_alert.py.fixed services/ops_alert.py`, then `cmp` printed no difference
  (`CMP_OK`), and the same two files read `93 passed`.
- Related pytest set above (13 files): `778 passed`.
- CI's mypy strict command (`mypy --strict --follow-imports=silent --config-file=pyproject.toml services/
  routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py`):
  `Success: no issues found in 150 source files`.
- `node scripts/prod-prober/run.mjs --self-test`: `SELF-TEST PASSED: 131/131 scenarios`.
- `npx vitest run src/__tests__/prod-prober-wiring.test.ts`: `1 passed`, `133 passed`.
- The SQL lane was not run (no SQL file changed). No `.planning` file other than this log changed.

## Re-review, round 3 (gsd-code-reviewer, 2026-12-02)

**Scope:** `git show 1d92a012e` (R2-M1, four files) at HEAD `94cbec112`, plus every `ops_alert.page`
caller whose repeat behaviour the new hold can change: the cadence route (`routers/cron.py`), the MT5
outage tracker and relaunch-debt page (`mt5_outage_alert.py`), the scrub reader
(`mt5_validation_liveness.py`), the readmit-ceiling reader, the three `mt5_server_clock` pages in
`job_worker.py`, the drill path, and the migration's post blocks (`20261201120000`, items 5 and 7).
**Depth:** deep.

**Verdict: R2-M1 is fixed, and the fix introduces no new MEDIUM+ defect. Status set to `clean`.**
Four new LOW items are recorded below, per the repo rule (not booked in `TODOS.md`).

### Re-measured at HEAD, not taken from the fix log

- The 13-file related pytest set from the fix log: `778 passed`.
- CI's mypy strict command: `Success: no issues found in 150 source files`.
- `node scripts/prod-prober/run.mjs --self-test`: `SELF-TEST PASSED: 131/131 scenarios`.
- `npx vitest run src/__tests__/prod-prober-wiring.test.ts`: `1 passed`, `133 passed`.
- **Scratch reproduction through the PRODUCTION settlement path.** The route tests stub
  `_schedule_founder_email` (see R3-L3), so this repro drives `page` and then `await_delivery`, which is
  the route's whole logic. It uses the real `_post_founder_email` with `SERVICE_KEY` unset, so the email
  is a real unconfigured failure and nothing goes over the network. Each post settles through
  `_settle_window`. Hourly `cron_sync/heartbeat_stale` posts with jitter
  `[0, +1.5, -0.8, +0.9, +1.2, -0.4, +2.0, -1.9]` s gave:
  - Sentry returning an event id: `[200, 200, 200, 200, 200, 200, 200, 200]`, 4 captures (ticks 0, 2, 4
    and 6, each one credited). Round 2's `[200, 503, 200, 503, ...]` is gone.
  - Sentry returning `None`: `[503, 503, 503, 503, 503, 503, 503, 503]`, 8 captures. A real failure
    still answers 503 on every tick, because `_settle_window` releases the window and the next post is
    admitted again.
- Not re-run: the SQL lane (no SQL file changed), and the neuter proof. A review is read-only, so this
  round relies on the fix log's PROOF-01. The reasoning matches it: neutered, the post at `t0 + 3601` is
  admitted inside the credit interval, the email returns 502 and the outcome is False, while the new test
  asserts True.

### R2-M1: fixed

- `_OUTAGE_REPEAT_HORIZON_S = max(3600, 3600 + 120) = 3720`. Only the outage branch of
  `_admit_through_window` reads it. The recovered branch and `inside_rule_interval` are byte-unchanged.
- **The hold can never end before the credit horizon.** `_sentry_credited_at[key]` is written only on an
  admitted page, and that same admission stamps `_last_alert_at[key]` with the same `now`.
  `_release_window` and `_drop_window_entries` only DELETE window entries. So whenever a window entry
  exists, its stamp is no older than the key's credit stamp. A repeat admitted at `stamp + 3720` is
  therefore at least 3720 s past the credit and is credited whenever Sentry returns an id. If the holder
  was admitted without credit (it was inside the interval, or had no event id) and delivered by email,
  the credit stamp is older still, so the argument holds there too.
- A suppressed repeat returns `_delivery_by_key[holder]`. That entry is written right after admission and
  popped only together with the window entry (`_release_window`), so a held repeat always reads its
  holder's real outcome, never the `delivered.set_result(True)` fallback.
- The remedy text in `cron-obs.mjs` now reads a 503 as "the route was reached and no channel took the
  page". The self-test and the wiring vitest are green (above).

### Phase 245's episode and credit semantics: unchanged

- **Open once, recover once.** A recovered page drops every outage entry of its source before anything
  else, so the next outage after a recovery finds no entry and is admitted whatever the horizon. The hold
  only ever covers a repeat inside one unbroken episode.
- **A relapse inside the window.** Scratch run: outage at t0, recovered at +1200 s, then the same outage
  every 600 s (+1800 s to +4200 s). Result: `[200, 200, 503, 503, 503, 503, 200]`, 7 captures, the last one credited at +4200 s. The relapse pages are
  admitted, are not credited inside `interval + margin` and are released. That is the documented KNOWN
  LIMIT (`ops_alert.py` module docstring, Phase 245 WR-02) and the same-cause relapse test in
  `test_mt5_outage_alert.py` (still green). This commit does not touch that path, because a relapse is
  admitted on a dropped entry, not a lapsed one.
- **Re-arming recovery.** A held repeat in [3600, 3720) no longer runs `_drop_window_entries(source,
  "recovered")`. That changes nothing: a recovery deletes the source's outage entries, and the next
  admitted outage deletes its recovered entries, so one source never holds an outage entry and a
  recovered entry at the same time.

### The recovered path: unchanged

The recovered branch still uses `OPS_ALERT_WINDOW_S`. A same-cause recovered notice can only repeat
after a relapse, and the relapse's admitted outage has already deleted the recovered entry. So the
[3600, 3720) band on the recovered side can only be reached by two recoveries with different causes, and
those have independent credit fingerprints. `_finish_recovered`, `_close_after_recovered` and
`_note_scrub_reader_success` read the outcome of their own admitted page, exactly as before.

### Callers whose repeat cadence changed

- **The cadence route, sustained `never_ran`, `heartbeat_stale`, `backfill_*` and `prod_prober`
  `cadence_gap` posts (hourly).** Held ticks answer 200 on the holder's credited outcome, and every
  second tick is a new credited capture. The episode posts (`run_failed`, `key_sync_failed` and both
  recovered causes) are posted once per episode (migration item 5), so the hold never meets them in
  steady state. The one way it could would be a second key tag opening one tick after the first
  `key_sync_failed` page. `cron-sync-trades` runs daily (`10 0 * * *` in `cron-manifest.json`), and tags
  open only on a new heartbeat pair, so that cannot happen on the schedule. A manual dispatch is the
  only route to it, which makes it the round-1 L6 class (constant cause) and not new here.
- **The MT5 outage tracker and the relaunch-debt page (one page per reading, 600 s).** Before the fix,
  the reading at +3600 s was admitted, not credited, and released, and the reading at +4200 s was
  credited. Now +3600 s is held and +4200 s is credited, so the human-visible notification time is
  identical and one uncredited capture disappears. `_note_outage_delivery` reads the holder's own future,
  which is already True.
- **The scrub reader.** Row pages carry a row-identity cause and never repeat. `reader_failed` pages
  once per episode (`reader_paged`) and re-pages only after a non-delivery has released the window. See
  R3-L2 for the one widened edge.
- **The drill.** It is a one-off manual `net.http_post` (Phase 245 plan 04). See R3-L2.
- **The `mt5_server_clock` pages and the readmit-ceiling reader.** Their bound moves from 3600 s to
  3720 s. Their comments ("one capture per (source, cause, event) per hour") still state a true upper
  bound.

### New LOW (recorded only, per the repo rule)

- **R3-L1: the sustained re-page cadence halved, and nothing in CONTEXT records it.** For an hourly
  poster the captures now land at 0, 2 h, 4 h and so on, instead of hourly. For the 600 s MT5 cadence
  they land every 70 minutes. D-05 is an upper bound (164.6.8 CONTEXT, verbatim: "Re-alert at most once an hour per cause"), so it is not violated,
  and the fix log calls the change "accepted". But `246-CONTEXT.md`'s review-round decisions do not carry
  it, unlike the WR-03 and WR-04 trade-offs. Two comments now name the wrong constant as the bound:
  `OPS_ALERT_WINDOW_S`'s comment ("Bounds how often a SUSTAINED outage re-pages", `ops_alert.py` about
  `:110`) and `routers/cron.py`'s `_PROBER_CADENCE_ALERT_WINDOW_S` comment. In both places the repeat
  horizon is the real bound. Fix: one line under "Review-round decisions", and point both comments at
  `_OUTAGE_REPEAT_HORIZON_S`.
- **R3-L2: the existing "a held repeat rides its holder's True" limit is 120 s wider for callers that
  store the answer.** Below 3600 s this was already the behaviour. Three edges reach the new
  [3600, 3720) band:
  - A new `reader_failed` episode after a silent end while a row outage stays open. No recovered page
    drops the entry, so `reader_paged` becomes True with no capture.
  - A second exhaustion row for the same strategy (`_cause_for` is per strategy, not per generation).
    `paged_at` is stamped with no capture.
  - A drill repeated 60 to 62 minutes after the previous one answers 200 with no capture.

  Each is rare, and each is the same class as the shipped sub-3600 behaviour.
- **R3-L3: the route tests' stub hides the settlement path.** The autouse fixture in
  `test_prober_cadence_alert.py` (about `:72`) replaces `_schedule_founder_email` with `emails.append`.
  That returns `None`, so `page` takes its non-Task branch, which resolves False WITHOUT releasing the
  window. `test_a_repeat_after_the_window_still_answers_503_when_nothing_delivers` therefore passes by
  riding a False holder, which production never does: there `_settle_window` releases the window and
  the repeat is admitted again. Its docstring is true for the stub only. The production outcome is the
  same 503 (measured above), so no verdict is wrong, but the test does not exercise the path it names.
  Fix: have the stub return a completed `asyncio.Task` resolving False, so `_settle_window` runs.
- **R3-L4: the remedy attributes every 503 to the route.** `cron-ops-staleness-delivery-failed` now says
  a 503 "means the route WAS reached". A 503 answered by the platform edge (a deploy or a restart) would
  read the same way. The route's own 503 carries the body detail `page not delivered`, which
  `net._http_response.content` shows. Fix: tell the operator to confirm that body before reading the 503
  as "no channel took the page".

---

_Re-reviewed: 2026-12-02_
_Reviewer: gsd-code-reviewer (round 3)_
_Depth: deep_

## Silent-failure re-hunt over the fix rounds (2026-12-02)

No new MEDIUM+ in 39c27b879..HEAD. Two LOW observations recorded only: the 3720 s repeat horizon applies to every source, so a sustained outage re-pages about every two hours (as decided in CONTEXT); an undelivered row recovery still suppresses the reader_failed notice (the WR-04 trade-off; the row path retries through the durable record).

## Migration renumbered (2026-12-02)

The migration was renumbered from 20261201120000 to 20261202160000 when the branch was rebased onto origin/main (newest stamp there: 20261201150000; no open PR carried a migration). The file names, the rollback, the RAISE texts, the gate's RED-UNDER-SETUP and twin file fields, and the function snapshot header carry the new stamp. This review, the plans and the summaries keep the old stamp as written at the time.
