# Phase 266: KEYAHEADCAP - Context

**Gathered:** 2026-12-06
**Status:** Ready for planning

<domain>
## Phase Boundary

A key-backed strategy whose own key has a key-mode `csv_daily_returns` day newer than the strategy's last return date is re-derived at the next refresher pass. Today it can be held for up to 7 days by Phase 214 FRESHTRUTH's no-advance weekly cap. Two refreshers apply that cap, and both are in scope:

1. The hourly single-key fan-out `public.enqueue_ledger_refresh_for_strategies`, a live SECURITY DEFINER function that runs hourly as `ledger_refresh_fanout` at :25. Its latest definition is `supabase/migrations/20261114152300_ledger_fanout_no_advance_weekly_cap.sql`.
2. The key-derive epilogue helper `_enqueue_linked_strategy_recompute` in `analytics-service/services/job_worker.py`.

Out of scope: the staleness view, the composite fan-out, the marks-paused weekly window (Phase 174), the 20-hour cooldown, the in-flight guard, the per-venue cap, the per-tick limit, the tiny-base rule (Phase 188), and any backfill.

**Phase input:** `266-DEBUG-INPUT.md` holds the full debug session `mt5-strategy-series-stale` (2026-12-05/06): root cause, PROD evidence and the eliminated hypotheses.

**Why it happened.** On 2026-11-25 three private MT5 strategies saw a withdrawal of about 94% of their equity. That made 11-26..12-03 tiny-base days on both the key series and the strategy series, so both stood still for 8 days, and on 12-03 the weekly cap armed (age 8). On 12-05 the key series moved on to 12-04. Both refreshers still judged "a completed refresh cannot move this series" from the strategy's own series, so they held the re-derive until about 2026-12-09 16:25Z/17:25Z. The cap's stated release condition is "a strategy whose broker later reports new days moves its last return date". For a key-backed strategy that condition can only fire after the re-derive that the cap itself blocks.

</domain>

<decisions>
## Implementation Decisions

### The founder ruling (deviation policy: recorded here AND in the ROADMAP entry)
- Founder ruling 2026-12-06, verbatim: "Narrow the cap (Recommended)". The question was whether to narrow Phase 214's "weekly cap, never exclude" ruling (founder Q1 = A) so that the cap releases when a strategy's key has newer days. Only that narrowing was ruled on.
- **What does not change:** no strategy is excluded, and the weekly cap still applies to every strategy whose key has no newer day. Two groups therefore keep the cap:
  - idle accounts whose key series is idle too (PROD today: one MT5 strategy whose last return and key newest are both 2026-10-09);
  - composites, which are excluded from this fan-out anyway.
- **Reversibility:** costly. The change is a forward migration on a live hourly SECURITY DEFINER function that auto-applies TEST→PROD on merge. Undoing it needs another forward migration.

### The fan-out predicate
- Add one conjunct to the no-advance OR-branch of the candidate query's cooldown CASE: `AND NOT EXISTS (SELECT 1 FROM public.csv_daily_returns r WHERE r.api_key_id = s.api_key_id AND r.date > lrs.last_return_date)`.
  - It is served by the unique index `csv_daily_returns_api_key_date_key (api_key_id, date)`.
  - The `csv_daily_returns_source_xor` CHECK means an `api_key_id` row is always a key-mode row, so strategy-mode rows can never match.
  - A strategy with no key (`s.api_key_id` NULL) matches nothing, so the branch behaves exactly as today. Such strategies are composites, which the cohort excludes by name.
  - **Reversibility:** costly. Same reason as above.
- Add the same conjunct to the Phase 214 SC-2 skip-count statement, which re-spells the whole no-advance signal after the last unlock. Otherwise a key-ahead strategy that loses its slot to the per-venue cap or the per-tick limit would be logged as held by the weekly cap, which is false. The skip row's meaning stays "held back ONLY because of the weekly cap".
- The marks-paused branch is left as it is. The ruling covers the no-advance cap only, and a marks pause is a different signal: the broker refusing marks.
- Re-base on the latest definition across all migrations before `CREATE OR REPLACE`: re-measure at HEAD that no migration newer than 20261114152300 defines the function. Change nothing else. The new file inherits the house discipline of 20261114152300:
  - a VAC-04 `prod-body-ack`, measured on the committed snapshot before the snapshot is regenerated;
  - the snapshot regenerated with `npm run schema:functions`;
  - the REVOKE re-issued;
  - the catalogue-only STEP 2 apply-time checks, with no row counts (the data-dependence linter);
  - gate needles assembled by concatenation and not repeated in prose (mutation-runner occurrence counting).

### The key-derive helper
- Drop the helper's no-advance arm, the `series_behind`/age ≥ 8/completed-kinds read. The helper reaches the window check only after proving `last_end < per_key_end`, where `per_key_end` is the newest key-mode day this derive wrote. Under the narrowed predicate the no-advance arm is therefore always false at that point. Keep:
  - the 20-hour cooldown;
  - the marks-paused weekly arm;
  - the in-flight guard;
  - everything else.
- Rewrite the constants comment ("the two refreshers share one clock") so it states the mirrored admission, narrowed, and says why the helper no longer needs the no-advance read.

### Tests (PROOF-01: each new or changed arm must be able to go RED on the pre-fix code)
- `analytics-service/tests/test_key_mode_linked_strategy_recompute.py::test_a_completed_refresh_that_cannot_move_the_series_gets_the_weekly_window` encodes today's behaviour. Rewrite it into the narrowed behaviour: a key derive that runs ahead, with a 30-hour-old completed refresh, now enqueues. Keep the marks-paused weekly test and the 20-hour test as they are.
- `supabase/tests/test_ledger_refresh_fanout.sql`:
  - The no-advance arms NA1..NA4 and SK1/SK2 must stay true under the narrowed predicate. Their fixtures either have no key-mode rows newer than the last return date, or gain an explicit statement that they have none.
  - Add a new "key ahead" arm: a strategy that is no-advance-shaped and inside its week, whose key has a key-mode day after its last return date, is admitted. It must be RED at 20261114152300. Also add a skip-count twin: the same strategy is not named in a skip row.
  - Every census the new arm moves must be updated (the arm-count prose, twin sections, RED-UNDER annotations, `scripts/mutation-floors.mjs` floors where the ratchet test requires it). Grep them all.
- Update the census in `analytics-service/tests/test_ledger_refresh_gates.py`. It pins which files define or spell the fan-out.

### Rollout and verification
- No backfill. The next admitted strategy derive writes 12-04 onward through the shared writer. The tiny-base days 11-26..12-03 stay absent by design, and must never be hand-filled.
- After the PROD apply, read PROD only, marker query first, through the Supabase MCP. The three strategies (prober md5 tags 6c8f6fec, a1697b00, bd9af788) should get a strategy-mode `derive_broker_dailies` at the next :25 tick. Their strategy-mode series should then reach their key's newest key-mode day. The Phase 246 strategy-freshness prober check should clear.
- **Confound to watch:** with no fix, the cap itself re-admits them at about 2026-12-09 16:25Z/17:25Z. A PROD reading taken after that time cannot tell the fix apart from the window expiring. If the apply lands after it, the verification rests on the lane arm plus a read of the live PROD function body, and says so.

### Decided autonomously
- [Predicate] Q: "Which key-mode signal releases the cap?" → Selected: "any key-mode csv_daily_returns row of the strategy's own api_key_id dated after lrs.last_return_date" — the debug's proposal; the same column the prober compares against; one indexed EXISTS.
- [Skip count] Q: "Narrow the skip-count statement too?" → Selected: "yes, the identical conjunct" — keeps the skip row truthful; it is one conjunct inside the same migration.
- [Helper] Q: "Mirror the conjunct in the helper or drop the arm?" → Selected: "drop the no-advance arm" — at that point the arm is provably always false; a test pins the new behaviour.
- [Helper logging] Q: "Add a log line when the helper skips inside its window?" → Selected: "no new log line" — not part of the root cause; keeps the change minimal (see Deferred).

### Claude's Discretion
- How the plans are split (likely one plan for the migration, lane arms and snapshot, and one for the helper and its pytest), plus wording of comments and the CHANGELOG.

</decisions>

<code_context>
## Existing Code Insights

### Reusable Assets
- `supabase/migrations/20261114152300_ledger_fanout_no_advance_weekly_cap.sql` is the full body to re-base. It already carries the house template for this exact kind of change: header sections, VAC-04 ack, STEP 2 catalogue checks, skip-count block.
- `supabase/tests/test_ledger_refresh_fanout.sql` holds the NA1..NA4 and SK1..SK3 arms, the fixture DECLARE rules and the RED-UNDER annotations.
- `analytics-service/tests/test_key_mode_linked_strategy_recompute.py` holds the helper's fake-supabase tests.

### Established Patterns
- A forward migration never edits an applied one, and an applied migration stays byte-identical.
- The function snapshot `supabase/schema/functions/enqueue_ledger_refresh_for_strategies.sql` is generated, never hand-edited.
- The mutation runner counts needle occurrences over raw file text, comments included.
- After the PROD apply, the bot or a pre-authorized PR re-dumps the baseline.

### Integration Points
- `ledger_refresh_staleness.last_return_date` and `stale_reason` are read and stay unchanged.
- `csv_daily_returns` key-mode rows are written by the key-mode derive.
- Railway deploys the analytics-service helper change after main CI is green.

</code_context>

<specifics>
## Specific Ideas

- The three affected strategies are all private and MT5, each on a different key. The fleet-wide PROD read on 2026-12-05 found exactly these three with key newest minus strategy newest greater than 2 days, and no other venue.
- Recurrence risk noted by the debug: the pre-withdrawal levels stay in the 30-day tiny-base window until about 2026-12-25. Further losses could stall both series again. Under the narrowed cap, once the key series moves the strategy follows within one tick.

</specifics>

<deferred>
## Deferred Ideas

- An INFO log line when `_enqueue_linked_strategy_recompute` skips inside its attempt window (the debug could not observe the 12-05 skip in any log). Not booked. Raise it only if a review finds it MEDIUM or higher.
- The prober compares max-vs-max without considering stated tiny days on the strategy side. That only affects the size of the reported gap, so it is out of scope.

</deferred>
