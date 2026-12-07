---
status: diagnosed
trigger: "three private MT5 strategies stopped getting new strategy-mode daily rows after 2026-11-25 (prober run 47572347017, strategy-freshness check)"
created: 2026-12-05T00:00:00Z
updated: 2026-12-06T00:00:00Z
goal: find_root_cause_only
---

## Current Focus

hypothesis: CONFIRMED (diagnose-only). The strategy-mode re-derive is THROTTLED, not failing: both refreshers apply the Phase 214 no-advance weekly window, judged on the strategy's OWN stored series, even after the strategy's key has written days the strategy lacks.
test: falsification prediction (no fix applied): with no attempt since 12-02, the hourly fan-out re-admits 6c8f6fec and a1697b00 at the 2026-12-09 16:25Z tick and bd9af788 at the 17:25Z tick (15:25Z still sees their 15:25:42/15:25:54 compute attempts inside 7 days; the idle 657695af's window opens only on 12-10, so it takes no mt5 slot). If no strategy-mode derive is enqueued for them by 12-09 18:00Z, the hypothesis is wrong.
expecting: once admitted, one strategy derive writes 12-04..latest (full-series upsert) and the prober clears.
next_action: hand back ROOT CAUSE FOUND; fix needs a founder call (it narrows the Phase 214 weekly-cap ruling).
bug_class: Bohrbug (deterministic: admission arithmetic over stored rows)
known_pattern_candidate: none in knowledge-base.md for this shape

reasoning_checkpoint:
  hypothesis: "The 3 strategies trail their keys because the 2026-11-25 ~94% withdrawal made 11-26..12-03 tiny-base days on BOTH series (both stood still 8 days), which switched both refreshers to the Phase 214 7-day no-advance window; when the 12-05 key derive wrote 12-04, the helper and the fan-out still judged 'cannot advance' on the strategy's own series and held the re-derive until ~12-09."
  confirming_evidence:
    - "PROD: key series also has no rows 11-26..12-03; key_inputs.tiny_base_days = exactly those 8 days; strategy_analytics.tiny_base_days = 11-26..12-01 (the 12-02 strategy derive's own statement)"
    - "PROD: strategy chain jobs every ~21h (20h window + :25 tick) 11-30..12-02, none after; 12-03 is the first day with age >= 8; weekly predicate true for all three (query 10)"
    - "PROD live fan-out body has the no-advance 7-day arm and never reads csv_daily_returns; helper L5625-5668 applies the same arm after already proving per_key_end > last_end"
    - "Test analytics-service/tests/test_key_mode_linked_strategy_recompute.py::test_a_completed_refresh_that_cannot_move_the_series_gets_the_weekly_window pins exactly this: a key derive that runs ahead plus a 30h-old completed refresh -> no enqueue"
  falsification_test: "No strategy-mode derive enqueued for 6c8f6fec/a1697b00 by the 2026-12-09 16:25Z tick and for bd9af788 by 17:25Z (no fix applied) would disprove it."
  fix_rationale: "The no-advance premise ('a completed refresh cannot move the series') is falsified the moment the strategy's own key has a key-mode day newer than the strategy's last return date; adding that test to the weekly arm lets the throttle keep its purpose (idle accounts like 657695af) and stops it from holding a strategy whose key has moved."
  blind_spots: "Helper skip on 12-05 not observed in a log (worker lines not retrievable). Exact 30-day peak behind the 12-03/12-04 tiny boundary not recomputed. A strategy whose key is in no allocator has no key-mode series, so the key-side signal does not exist for it (0 of 13 in scope today)."
  candidate_causes:
    - "code: Phase 214 weekly no-advance window judged on the strategy series only (fan-out 20261114152300 + mirrored helper e71d1282a) -- ROOT CAUSE"
    - "data: 2026-11-25 ~94% withdrawal -> 8 tiny-base days on both series (Phase 188 rule working as designed) -- TRIGGER"
    - "code (eliminated): strategy-mode derive failing/refusing -- every run done, tiny days agree"
    - "config/environment (eliminated): fan-out cron dormant or erroring -- 24 ok runs/day"
    - "monitoring (contributing to the reported magnitude only): prober compares max-vs-max, so '9 days' counts stated tiny days; the real missing strategy days are 12-04 onward"
  and_gate: "yes. Both needed: the data condition (>= 8 days with no strategy-series advance, here from tiny-base leave-out) arms the weekly window, and the code condition (the window ignores the key series) keeps it armed after the key advances. Without the stall the 20h window would have re-derived within a day; without the key-blind window the 12-05 helper would have enqueued at 01:31Z."

## Symptoms

expected: each strategy's newest strategy-mode daily row tracks its linked key's newest key-mode daily row (within ~1-2 days)
actual: strategies 6c8f6fec, a1697b00, bd9af788 (private, MT5) newest strategy-mode day 2026-11-25; their keys' newest key-mode day 2026-12-04 (9-day gap)
errors: none reported; strategy_analytics.computed_at 2026-12-02 status complete
reproduction: Phase 246 strategy-freshness prober check (run 47572347017)
started: after 2026-11-25

## Eliminated

- hypothesis: the strategy-mode derive is skipped, refused or failing after 11-25
  evidence: 7 strategy-mode derive_broker_dailies runs after 11-25 (11-26, 11-30 x2, 12-01, 12-02) all 'done' with no error, each chained a 'done' compute; the 12-02 run stated tiny_base_days 11-26..12-01, exactly the key derive's own statement for those days.
  timestamp: 2026-12-05

- hypothesis: a ship around 11-25 (225/228/229/230/234/236/251/256/261/263) broke the MT5 strategy derive
  evidence: key and strategy series agree day for day through 11-25 and both state the same tiny days after it; the gap is the tiny-base rule (Phase 188, 11-04) applied to a 2026-11-25 withdrawal; key derives ran 'done' daily throughout.
  timestamp: 2026-12-05

- hypothesis: the strategy-to-key link changed
  evidence: each strategy's api_key_id points at the key whose key_inputs/series are read above (three distinct keys, all mt5); the strategy derive's tiny days match that key's.
  timestamp: 2026-12-05

- hypothesis: a cron/job filter excludes these strategies (status, venue, revoked, in-flight, failed-enqueue)
  evidence: status private is admitted by the fan-out; ledger_refresh_fanout runs hourly OK; the strategies ARE admitted every ~21h until 12-02. The only filter that changed for them is the cooldown window switching 20h -> 7d on 12-03 (age >= 8).
  timestamp: 2026-12-05

## Evidence

- timestamp: 2026-12-05
  checked: local checkout vs origin/main
  found: local main is at v0.133.81.0 (7b31cdc4b); origin/main at v0.133.137.2 (c5036444). All code reads below are from origin/main via git show/git grep, checkout untouched.
  implication: code citations are origin/main line numbers.

- timestamp: 2026-12-05
  checked: Supabase MCP availability
  found: MCP execute_sql tool not surfaced to this agent; used the memory-sanctioned fallback `supabase db query --linked -f <file>`, one SELECT per Bash call. Marker query first: answered PRODUCTION.
  implication: all PROD reads are single read-only SELECTs.

- timestamp: 2026-12-05
  checked: scripts/prod-prober/arms/freshness.mjs FRESHNESS_STRATEGIES_SQL (origin/main ~L184-205)
  found: prober tags are left(md5(id),8), not id prefixes. Comparison is max(strategy-mode day) vs max(key-mode day) only; stated tiny_base_days are NOT considered on the strategy side.
  implication: the 9-day number is max-vs-max; it does not by itself say 9 days of data are missing.

- timestamp: 2026-12-05
  checked: PROD, the 3 strategies (md5 tags 6c8f6fec, a1697b00, bd9af788)
  found: all private, mt5, three DIFFERENT keys; strategy newest 2026-11-25, key newest 2026-12-04; strategy_analytics complete, computed_at 2026-12-02 15:25-16:26Z.
  implication: matches the prober.

- timestamp: 2026-12-05
  checked: PROD csv_daily_returns >= 2026-11-20 both modes for the 3
  found: KEY-mode ALSO has no rows 2026-11-26..2026-12-03. Key series: ...11-24, 11-25, then 12-04 (created 2026-12-05 ~01:31Z, return 0). Strategy series ends 11-25 (written 11-26 01:50Z).
  implication: both series stood still for 8 days; only the key series moved on 12-05. The real strategy-side lag is ONE day (12-04), not nine.

- timestamp: 2026-12-05
  checked: PROD key_inputs (allocator_equity_derived kind key_inputs:<key>) for the 3 keys, computed 2026-12-05
  found: tiny_base_days = 2026-11-26..2026-12-03 (8 days) on all three; flows show a single withdrawal on 2026-11-25 of roughly 94% of the account's equity (sampled key); nav_mark 12-04 at roughly 6% of the pre-withdrawal level; dropped_day_pnl lists 11-26..12-03 (zero except one gain of about 13% of the base on 12-03); anchor_null_reason null.
  implication: the derive deliberately left 11-26..12-03 out under the tiny-base rule (services/tiny_base.py TINY_BASE_FRACTION 0.05, TINY_BASE_WINDOW_DAYS 30: tiny when 0 < base < 0.05 * peak level of the previous 30 days). After a ~94% withdrawal the remainder sat under 5% of the 30-day peak. 12-04 came back because its base (the level after the 12-03 gain) cleared 5% of the 30-day peak while 12-03's base had not; either the 12-03 gain, the window peak falling as older levels rolled out, or both, moved it across. RECURRENCE: the pre-withdrawal levels stay in the 30-day window until about 2026-12-25, so a further loss on these accounts before then can put days back under the floor and stall both series again. Data-driven, not a ship.

- timestamp: 2026-12-05
  checked: PROD strategy_analytics.data_quality_flags + ledger_refresh_staleness for the 3
  found: strategy tiny_base_days = 11-26..12-01 (stated by the 12-02 strategy derive); last_return_date 2026-11-25; stale_reason series_behind; marks_trailing_since null.
  implication: the strategy-mode derive WORKS and agrees with the key-mode derive as of 12-02. Nothing is refused or failing.

- timestamp: 2026-12-05
  checked: PROD compute_jobs, strategy-target, created >= 2026-11-22
  found: strategy-mode derive_broker_dailies + compute_analytics_from_csv chain ran 'done' daily 11-22..11-26 (source ledger-refresh, created the second the key derive finished = the key-derive epilogue helper); none 11-27..11-29; then 11-30 00:25/01:25, 11-30 21:25/22:25, 12-01 18:25/19:25, 12-02 15:25/16:25 (hourly fan-out at :25 with the 20h cooldown); NONE after 12-02. All done, no errors. (Unrelated: poll_positions failed_final on 6c8f6fec 11-25/11-26 "'Mt5Session' object has no attribute 'fetch_positions'".)
  implication: 11-27..11-29 nothing because key series also ended 11-25 (helper skips when last_end >= per_key_end). From 12-03 on, last_return_date is >= 8 days old with done derive+compute since 11-30, so the Phase 214 weekly cap applies: next admission = last attempt 12-02 15:25 + 7d = ~12-09.

- timestamp: 2026-12-05
  checked: PROD compute_jobs, key-target, created >= 2026-11-24
  found: key-mode derive_broker_dailies 'done' every day at 00:40Z for all 3 keys, including 12-05.
  implication: key-mode derive is healthy; the 12-05 run is the one that wrote 12-04 and should have triggered the strategy re-derive.

- timestamp: 2026-12-05
  checked: job_worker.py _enqueue_linked_strategy_recompute (origin/main L5499-5687) + constants L5460-5487
  found: helper enqueues only when the strategy's last_return_date (from ledger_refresh_staleness, i.e. the strategy's OWN stored series) < per_key_last_day, but then applies the SAME weekly window as the fan-out (weekly when stale_reason == series_behind AND age >= 8 AND both kinds done since last_end+5; L5625-5651), and skips if any attempt is inside the window (L5653-5668). The comment at L5460-5466 says it deliberately mirrors the fan-out admission of 20261114152300 "so the two refreshers share one clock" (Phase 155.2 plan 16 WR-03).
  implication: the helper has direct proof the series CAN now move (per_key_last_day 12-04 > last_end 11-25), yet the no-advance throttle (whose premise is "a completed refresh cannot move the series") still blocks it. Silent skip: no log line on this branch.

- timestamp: 2026-12-05
  checked: supabase/migrations/20261114152300_ledger_fanout_no_advance_weekly_cap.sql header
  found: the weekly window keys on the strategy's own last_return_date and stale reason; its stated release condition is "A strategy whose broker later reports new days moves its last return date, drops out of the signal and is back on the daily window."
  implication: that release condition can only fire AFTER a strategy re-derive, which the window itself blocks. For a key-backed strategy the new days show up first on the KEY series, which neither refresher consults when choosing the window. Chicken-and-egg: up to 7 days of lag after the broker reports again.

- timestamp: 2026-12-05
  checked: PROD live public.enqueue_ledger_refresh_for_strategies (pg_proc.prosrc) + cron.job
  found: live body carries the no-advance branch (cj4 derive done) and THEN INTERVAL '7 days'; it does not read csv_daily_returns (the key series) at all; scheduled as ledger_refresh_fanout @ '25 * * * *', active. cron_runs: 24 ok runs/day 11-29..12-04, 22 so far on 12-05, no errors.
  implication: the hourly refresher is alive and applies the weekly window keyed only on the strategy's own series; nothing else re-derives an mt5 strategy (cron_sync defers mt5).

- timestamp: 2026-12-05
  checked: fan-out candidate ranking (20261114152300, venue_rank <= 2 per exchanges[1], LIMIT 4)
  found: at most 2 mt5 strategies per tick, which is why bd9af788's strategy chain always ran one hour after the other two (11-30, 12-01, 12-02).
  implication: corroborates that the :25 strategy chains came from the fan-out.

- timestamp: 2026-12-05
  checked: job_worker.py key-mode >=2-day exit call site (origin/main ~L13081-13087) and <2-day exit (~L12689-12697)
  found: per_key_last_day = max(date) of the per-key rows THIS derive wrote. 11-27..12-04 runs: key series ended 11-25 (tiny days left out) so per_key_end == last_end -> helper `continue` (L5593). 12-05 run: per_key_end 12-04 > 11-25 -> reaches weekly check -> weekly true (age 10 >= 8, done derive+compute since 11-30) -> attempt 12-02 inside 7d -> silent skip.
  implication: explains every gap in the strategy job timeline.

- timestamp: 2026-12-05
  checked: PROD fleet-wide: non-archived strategies with api_key_id (scope 13), key-mode newest minus strategy-mode newest > 2, or either side null
  found: exactly 3 rows: 6c8f6fec, bd9af788, a1697b00 (mt5, private, gap 9). No strategy with a null side. No other venue.
  implication: blast radius of the symptom today = these 3.

- timestamp: 2026-12-05
  checked: PROD every stale non-archived strategy in ledger_refresh_staleness with the no-advance weekly flag computed
  found: 4 stale, all mt5 private, all weekly_no_advance = true: the 3 above (key newest 12-04 > last_return 11-25) and 657695af (last_return 10-09, key newest 10-09).
  implication: 657695af is the case the weekly cap was built for (key series idle too) and is correctly throttled; the 3 are the only ones whose key has moved past the strategy, i.e. the only ones wrongly throttled.

- timestamp: 2026-12-05
  checked: Railway logs (CLI, no variables read) for the 12-05 key derives. compute_jobs.claimed_by = one worker host for all three (claimed 00:58:18Z / 01:31:38Z / 01:32:39Z). Pulled deployment 3d279f9e (active 12-02 19:30Z..12-05 ~20:15Z) unfiltered for 01:31:30-01:32:10Z, and the quantalyze-analytics-backfill service for the same window.
  found: only a reset_stalled_compute_jobs line (01:31:29) and a claim line (01:31:35) on the analytics deployment; NONE of the derive's own requests (csv_daily_returns upsert, key_inputs upsert at 01:31:50) appear, so the retrievable stream does not carry the derive's lines for this window. Backfill service: nothing.
  implication: the helper's 12-05 skip is INFERRED FROM CODE AND STORED STATE, not observed in a log. The signature that would prove it (a compute_jobs?...status=eq.done read, issued only in the no-advance arm, followed by no rpc/enqueue_compute_job) could not be retrieved. Does not change the root cause: the hourly fan-out (DB-side, logs nothing per strategy) independently applies the same window and also enqueued nothing for these three after 12-02.

- timestamp: 2026-12-05
  checked: git history of the involved rules on origin/main
  found: tiny-base rule cdb906143 2026-11-04 (Phase 188, unchanged since); fan-out weekly no-advance cap 2d1020dd5 2026-11-15 (Phase 214, migration 20261114152300); helper + its mirrored weekly window e71d1282a 2026-11-20 (Phase 155.2 LIVEPARITY gap closure, #1297). Ships of 11-24..11-26 (225, 228, 229, 230, 234, 236, 251...) change neither rule; the 12-02 strategy derive's stated tiny days agree with the key derive.
  implication: no ship around 11-25 caused the stop; the trigger was data (the 11-25 withdrawal) meeting the 11-15/11-20 throttle.

## Resolution

root_cause: "The Phase 214 FRESHTRUTH no-advance weekly cap decides 'a refresh cannot move this strategy's series' from the strategy's OWN stored series (ledger_refresh_staleness.last_return_date + stale_reason + done jobs since last_return_date+5) and never consults the strategy's key-mode series. Both refreshers apply it: the hourly fan-out public.enqueue_ledger_refresh_for_strategies (supabase/migrations/20261114152300_ledger_fanout_no_advance_weekly_cap.sql, live on PROD) and the key-derive epilogue helper _enqueue_linked_strategy_recompute (analytics-service/services/job_worker.py L5625-5668 on origin/main, mirrored on purpose per L5460-5466, e71d1282a). So when a key-backed strategy's series has stood still >= 8 days and its key then writes a new day, the re-derive that would carry that day over is held for up to 7 days after the last attempt."; "TRIGGER (data, by design): a 2026-11-25 withdrawal of ~94% of equity made 2026-11-26..2026-12-03 tiny-base days (Phase 188 rule, 5% of the 30-day peak) on both series, so both stood still for 8 days, which armed the weekly window on 12-03 (age 8). The key series resumed with 12-04 on 12-05 01:31Z; the strategy re-derive is held until about 2026-12-09 16:25Z/17:25Z."
fix: "NOT APPLIED (diagnose-only). Proposed: make the no-advance arm false when the strategy's own key has a key-mode day newer than the strategy's last return date. (1) Forward migration re-basing enqueue_ledger_refresh_for_strategies on 20261114152300 (the latest definition), adding to the no-advance OR-branch: AND NOT EXISTS (SELECT 1 FROM public.csv_daily_returns r WHERE r.api_key_id = s.api_key_id AND r.date > lrs.last_return_date). (2) The helper mirrors it: it only reaches the window check after proving per_key_end > last_end (L5593), so its no-advance arm (L5630-5651) is always falsified there; drop that arm in the helper (keep the 20h cooldown, the marks-paused weekly arm and the in-flight guard). Update the pinning tests: test_key_mode_linked_strategy_recompute.py::test_a_completed_refresh_that_cannot_move_the_series_gets_the_weekly_window (encodes today's behaviour), supabase/tests/test_ledger_refresh_fanout.sql no-advance arms (NA1..NA4, SK1/SK2 + a new 'key ahead' arm), and the census in analytics-service/tests/test_ledger_refresh_gates.py. Needs founder sign-off: it narrows the Phase 214 founder ruling (Q1 = A, weekly cap never exclude)."
verification: "Diagnosis only. Prediction recorded in Current Focus (re-admission at 2026-12-09 16:25Z / 17:25Z with no fix)."
files_changed: []
