---
phase: 272-okxarchive-okx-fills-reads-reach-as-far-back-as-the-account
reviewed: 2026-12-09T23:21:00Z
reviewed_at_sha: 95f26774ddb0c7a571a034df79ba1d6ff71c247a
diff_base: 556b64c3b
depth: deep
files_reviewed: 20
files_reviewed_list:
  - analytics-service/scripts/okxbegin_probe.py
  - analytics-service/services/analytics_runner.py
  - analytics-service/services/binance_sync_flags.py
  - analytics-service/services/exchange.py
  - analytics-service/services/job_worker.py
  - analytics-service/services/okx_archive_fills.py
  - analytics-service/services/okx_archive_fills_chain.py
  - analytics-service/tests/test_binance_sync_flags.py
  - analytics-service/tests/test_binancefills_cursor.py
  - analytics-service/tests/test_csv_analytics_runner.py
  - analytics-service/tests/test_derive_broker_dailies_dualmode.py
  - analytics-service/tests/test_nullanchor_bound.py
  - analytics-service/tests/test_okx_archive_fills_apply.py
  - analytics-service/tests/test_okx_archive_fills_chain.py
  - analytics-service/tests/test_okx_archive_fills_job.py
  - analytics-service/tests/test_okx_archive_fills_walk.py
  - analytics-service/tests/test_okx_archive_floor_readers.py
  - analytics-service/tests/test_okxbegin_probe.py
  - docs/runbooks/README.md
  - docs/runbooks/okxarchivefills-backfill.md
findings:
  critical: 0
  warning: 3
  info: 10
  total: 13
  necessity: 0
status: issues_found
---

# Phase 272: Code Review Report

**Reviewed:** 2026-12-09T23:21:00Z (at `95f26774d`, diff base `556b64c3b`)
**Depth:** deep
**Files Reviewed:** 20
**Status:** issues_found

Severity mapping used here: `CR-` = HIGH/CRITICAL, `WR-` = MEDIUM, `IN-` = LOW/INFO. Each finding is
tagged **user-facing / data-integrity: yes/no**.

## Summary

I reviewed the whole phase diff (`git diff 556b64c3b..HEAD -- analytics-service docs`, 20 files). I
traced the walk end to end: the chain predicate, the spend guard, `walk_cursor`/`walk_remaining`, the
job's in-claim cursor read in `_prepare`, `plan_fill_quarters(remaining=)`, `_prior_applies` and the
dispatch error path. I checked the canonical-key choice against the real
`compute_jobs_one_inflight_per_kind_api_key` index and the `api_keys_sync_status_check` vocabulary in
`supabase/schema/baseline.sql`. I followed the `okx_fills_reach_clamped` carry through every wholesale
writer of `data_quality_flags`, read the probe with the GET allowlist (`_GET_PREFIXES`,
`_READ_METHODS`) and `ReadOnlySupabase` it relies on, and read the runbook diff.

Verified clean:
- **The spend guard cannot be bypassed by chained enqueues.** It reads every `okx_archive_rebuild`
  job of the account (any mode) created in the last 14 days. It holds on any in-flight status,
  `failed_retry` included (the unique index does not cover that status, but the guard does). It also
  holds on any `updated_at` in the current UTC day, and an unparseable `updated_at` holds too. I
  checked `baseline.sql` for writers that bulk-touch finished `compute_jobs` rows, which would hold
  the guard forever, and found none. A plain `okx_archive_rebuild` grep over `analytics-service/services`,
  `routers`, `src` and `supabase/migrations` shows the chain as the only automatic enqueuer. The
  other hits are the handler, the timeout table, a display label, tests and the kind's own migration,
  whose comment says an operator enqueues it.
- **The walk terminates.** `remaining` only shrinks, because each step reads `derived[-4:]` of the
  intersection, so a step never re-emits a quarter it was given. An empty intersection takes the
  `finished` → `nothing_to_read` exit, and that row is never a cursor.
- **Stored-metadata parsing fails closed.** `walk_remaining` rejects a non-`done` status, a non-mapping
  metadata block, an override row, a non-`applied` outcome, a non-list or empty list and any tag that
  is not `YYYY-Qn`. `walk_cursor` returns None on any unparseable `created_at`.
- **The venue-scoped clear is correct.** `_okx_read` is set only in the OKX arm and reset with
  `_binance_read` on the orphan path. The OKX clear passes `keys=OKX_SYNC_FLAG_KEYS` and the Binance
  clear takes the Binance default, so neither venue's read can pop the other's keys. Arms in
  `test_binancefills_cursor.py` pin both directions.
- **The carry reaches every PYTHON wholesale writer that already carried the Binance keys.** The OKX
  key rides `carry_binance_sync_flags`/`read_binance_sync_flags`: the derive prestamp, the
  derive-failed stamp, the CSV runner and its insufficient, truncated, config-failed and
  sibling-failure writers. Composite writers do not carry, but composites have no key and no sync.
  Scope: the TypeScript `src/app/api/keys/sync/route.ts` `membership_unknown` stamp also replaces the
  column, but only when no completed row exists, and it drops the Binance keys the same way. That is
  pre-existing and out of scope.
- **The bills floor no longer follows the fills floor.** `test_the_bills_floor_does_not_follow_the_fills_floor`
  patches the fills floor to 0 and would go red if `_okx_archive_floor_ms` delegated to it.
- **The probe is read-only.** Venue calls resolve only `private_get_*` and the other GET prefixes;
  the database handle exposes `select` only; output goes through `emit_record` with a closed
  vocabulary plus `assert_sanitized`. **Plan 06 has not run** (no SUMMARY, and the floor function is
  byte-identical), so every probe finding below is pre-run.
- Tests: the 11 phase test files pass (845 passed). `mypy --strict` is clean on the 6 changed service
  modules.

**Tests that cannot fail.** Most new arms can fail on their own. W12 (`test_okx_archive_fills_apply.py`)
drives real applies through `no_entry` and `failed` and counts POSTs across claims. The walk, cooldown
and malformed-block arms drive the real chain and the real `_prepare`. W8 depends on the fake honouring
the `metadata->>mode` filter, so it exercises that filter. The carry arms drive the real
`run_derive_broker_dailies_job` prestamp and derive-failed stamp and the real CSV rebuild, not only the
helper. The floor-reader census walks the AST of `services/`, `routers/` and `scripts/`. The probe tests
pin read-only on the file text, including a pin that proves it can fail. Two weak spots: W14's budget
line is vacuous (IN-10), and no arm changes the plan between claims, which is the gap WR-02 describes.

MEDIUM findings: **WR-01** (canonical enqueue key not health-checked), **WR-02** (walk cursor and plan
re-derived on every claim) and **WR-03** (an override reading the anchor quarter permanently ends the
walk, which the docs deny).

**The 14-day re-walk** (asked by the caller; IN-01): a budget question, not a data-integrity one, and
not a breach of the ruling. Each step stays inside one job's applies per UTC day, and the writes are
idempotent upserts behind the same gates. The cost is a recurring spend that grows with history length
and has no end state for a sparse account. It shares a day with the OKXHISTORY rebuild, which the
guard does not cover. Rated LOW.

I read `necessity-review.md`. No finding qualifies as necessity.

## Warnings

### WR-01: The canonical enqueue key is not proven healthy, so a broken lower-id sibling can stall the account's archive backfill (MEDIUM — user-facing / data-integrity: yes, conditional; completeness of older fills, no corruption)

**File:** `analytics-service/services/okx_archive_fills_chain.py:278-287, 354-367, 397`
**Issue:** Before this phase the chain enqueued on the syncing key. The chain runs on the sync's DONE
path, so that key had just been shown to work at OKX. The chain now enqueues on `min(connected_ids)`,
where "connected" means only `is_active is True`, `disconnected_at IS NULL` and
`sync_status != 'revoked'`. `api_keys_sync_status_check` also allows `error`, `sign_in_failed` and
`rate_limited`, and all three read as connected. So the chosen key can be one OKX is refusing while a
healthy sibling, the syncing key, goes unused.

What I traced:
- A venue refusal in the job (for example a ccxt `AuthenticationError` from `_check_account`'s
  `private_get_account_config`, which `_okx_bills_fetch_with_backoff` re-raises) is not caught by
  `run_okx_archive_fills_job`. It reaches `dispatch`, where `classify_exception` writes a sanitized
  message with no `okx_archive_rebuild: ` prefix. `_counts_toward_cooldown` ignores that row, so the
  next day's sync chains again on the same key. Each such job fails before any apply, so no budget is
  spent, but the account is never read.
- Only the allocator poll stamps `sync_status` (`_map_exception_to_sync_status`: auth and permission
  errors become `revoked`). In `job_worker.py` the strategy `sync_trades` path writes no `sync_status`.
  So a key that is not polled as an allocator key and that OKX now refuses can stay "connected", and
  so can an `error` key. Either one, if it is the lowest id, holds the backfill for every strategy on
  the account.

The conditions are narrow: it needs a broken sibling with a lower id. But the effect conflicts with the
founder rule that a dead key affects only itself. Nothing in the 272 SUMMARYs records it as an accepted
limit. W19 and W20 cover only inactive, disconnected and revoked siblings.

A related case that did not start with this phase: a key that gained trade permission at OKX stops with
the named `perm_not_read_only`, which holds the account-wide cooldown. That cooldown was already
account-scoped before 272, so an untrusted key that synced first already held the account. What 272
changes is that order-dependent outcome into a deterministic one whenever that key is the lowest id.
**Fix:** Keep the deterministic per-account choice for dedupe, but choose only among keys that look
healthy, and fall back to the syncing key, which has just proven itself:
```python
_HEALTHY_SYNC = frozenset({"idle", "syncing", "computing", "complete", "complete_with_warnings"})
healthy_ids: set[str] = set()
for krow in account_key_rows:  # keep the rows from _read_account_keys (also select sync_status)
    kid = krow.get("id")
    if isinstance(kid, str) and kid.strip() and _key_reads_connected(krow) \
            and krow.get("sync_status") in _HEALTHY_SYNC:
        healthy_ids.add(kid)
enqueue_key_id = min(healthy_ids) if healthy_ids else key_id
```
Add a W19-style arm with an `error` sibling. Record the `perm_not_read_only` interaction in the runbook.

### WR-02: The walk cursor, and with it the quarter plan, is re-derived on every claim, so one job can switch plans mid-life and spend past one job's budget (MEDIUM — user-facing / data-integrity: no, apply budget)

**File:** `analytics-service/services/okx_archive_fills.py:1005-1014, 1049, 1428`; `analytics-service/services/okx_archive_fills_chain.py:179-200`
**Issue:** A fills job is claimed many times: it defers while OKX builds the files, and lives up to
24 h. `_prepare` runs on every claim and calls `walk_cursor(recent_fills_apply_rows(..., now_ms))`
each time, over a window that slides with `now_ms`. If the predecessor row leaves the 14-day window
between two claims, or a manual derived-mode job on another key finishes `done` in between (the
runbook allows a manual derived read, and the guard does not dedupe it), the cursor changes and
`plan.read` flips. A walk step (for example `2025-Q1, 2025-Q2`) becomes a fresh read of the newest
four. `_prior_applies(job, plan.read)` only returns counts for the current plan's quarters, so the new
quarters start at 0 applies. The next result write rebuilds `result["quarters"]` from the new plan and
drops the old quarters' counts. One job can then POST up to 2 applies on each walk quarter and 2 on
each of the newest four: up to 2 x (walk quarters + 4), so 12 for a two-quarter step and 16 for a
four-quarter step, all in one job. The ruling's bound is 8 a day ("must never let one account's
chained reads spend more … than one job already may"). The walk also restarts from the top. This trace
comes from reading the code. It was not reproduced in a test; W12 counts applies across claims only for
a plan that never changes.

The trigger is rare: a walk step claimed about 14 days after its predecessor was created, for example
after about 12 days of transient (non-counting) step failures or paused syncs. Or an operator breaks
the runbook's one-job-at-a-time rule. The same instability already existed when `today` crossed a
quarter boundary; the walk adds a second, unrecorded source.
**Fix:** Pin the plan for the job's life. On a re-claim, take the plan from the job's own stored
`metadata.member_progress`: if `info.walk` is set and `quarters` lists the planned quarters, reuse
those quarters and do not re-read the cursor. Read the cursor only on the first claim (no stored
block). Add an arm that ages the predecessor out of the window between two claims and asserts the
same `quarters` and total applies of at most `APPLY_BUDGET`.

### WR-03: An override read that stores a fill within 2 days of the anchor permanently ends the walk with middle quarters unread, though the docs say an override never ends a walk (MEDIUM — user-facing / data-integrity: yes, silent fill gap; operator-triggered)

**File:** `analytics-service/services/okx_archive_fills_chain.py:50, 337-343`; `docs/runbooks/okxarchivefills-backfill.md:592-596`
**Issue:** `_chain` returns `fills_reach_anchor` (line 342) before it reaches the spend guard or the
walk check. Suppose a walk has read `Q5..Q8` and left `Q1..Q4`, and an operator then runs the
documented `quarters` override for the anchor's quarter (`Q1`). If the account traded in its first two
days, that read writes a fill within `REACH_SLACK_MS` of the anchor. Every later sync of that strategy
then returns `fills_reach_anchor`, so `Q2..Q4` are never chained again. For a single-strategy account
nothing else re-enters the chain, and the gap is permanent. After the 14-day window, no live job names
those quarters in `over_cap_quarters` any more.

The `fills_reach_anchor` ordering is older than this phase. Before 272, the old runbook told
operators to reach over-cap quarters "newest first", and that order never jumps the earliest fill to
the anchor. What 272 adds is the defect around it:
- the module docstring (line 50: "An operator's override read neither ends nor redirects the walk")
  and runbook section 14 ("never ends a walk or moves its cursor") both say this cannot happen;
- the new section 14 drops the "newest first" instruction.

So an operator following the new text can create the gap. W15 stores no such fill, so no arm covers
the case. The repo's tag rule is on the caller: the code behaviour is not new, but the docs that invite
it are.
**Fix:** Either let a due walk step take precedence over the earliest-fill heuristic, or fix the docs.
For the first, read the account's `walk_cursor` before the `fills_reach_anchor` return, and if a
cursor exists, skip that return and fall through to the guard and the walk check. Pin it with an arm:
an override row that wrote a fill near the anchor, a walkable step, and the verdict `enqueued`. At
minimum, correct both doc sentences and restore "newest first" for manual override reads.

## Info

### IN-01: Sparse accounts re-walk their whole older history every cycle (LOW — user-facing / data-integrity: no; budget only, within the ruling)

**File:** `analytics-service/services/okx_archive_fills_chain.py:337-343, 385-393`; `docs/runbooks/okxarchivefills-backfill.md:617-625`
**Issue:** The cooldown expires `14 + ceil(N/4) - 1` days after the fresh read. Then, for as long as
the strategy's earliest stored fill is more than 2 days after its first daily return (an account with
no trades in its first days), the chain starts a fresh read and re-walks every older quarter. Links
are usually dead by then, so each quarter costs about one counted apply per cycle: roughly N applies
per cycle, against at most 8 per 14 days before this phase. Each step stays inside one job's applies
per UTC day, and the writes are idempotent upserts behind the same gates (legacy gate included). So
there is no data-integrity risk and no breach of the per-UTC-day ruling. The costs are budget and
noise: a recurring spend that grows with history length, on days the operator-run OKXHISTORY rebuild
shares unguarded, and a fresh chance each cycle of a `fills_legacy_mismatch` stop if stored fills
drift. The runbook's limit 4 ends with "Behaviour unchanged here.", which contradicts the sentence
before it ("each cycle is longer than before the walk existed").
**Fix:** Optional: give the walk an end state, for example treat a finished walk whose oldest step
read the anchor's quarter as answering the strategy for longer than 14 days. In any case, reword
"Behaviour unchanged here."

### IN-02: A `fill_strategy_ids`-narrowed derived read both reads and becomes the account's walk cursor (LOW — no)

**File:** `analytics-service/services/okx_archive_fills_chain.py:203-260`; `analytics-service/services/okx_archive_fills.py:366-370, 1005-1007`
**Issue:** `walk_remaining`/`walk_cursor` exclude only `metadata.quarters` overrides. A derived-mode
job narrowed with `fill_strategy_ids` intersects the account cursor with its own strategy's anchors.
For a newer strategy that intersection is often empty, so the job takes `finished`/`nothing_to_read`
and becomes the newest `done` derived row. That ends the account-wide walk for at least 14 days. A
narrowed read with `applied` and its own `over_cap_quarters` redirects the walk instead. The docs only
discuss overrides. The path is not in the runbook, which lowers the exposure.
**Fix:** Treat `metadata.fill_strategy_ids` like `quarters` in both selectors: skip the row as a
cursor and never read the cursor in such a job.

### IN-03: The per-UTC-day spacing assumes OKX's apply quota resets at UTC midnight (LOW — no)

**File:** `analytics-service/services/okx_archive_fills_chain.py:263-275`
**Issue:** A step whose last write is at 23:xx UTC and the next step at 01:50 UTC can put up to 16
apply POSTs inside about 3 hours. If OKX counts its "12 a day" on a rolling window or from UTC+8 (the
archive files are cut at UTC+8), the second job meets a rate limit. That rate limit is handled as a
defer with the count given back, so nothing breaks. The ruling is worded per UTC day and is met as
written; RESEARCH A1 is still open.
**Fix:** None required. Optionally hold the guard for 24 h after the last `updated_at` instead of to
UTC midnight.

### IN-04: `walk_cursor` fails closed in the chain but toward a fresh read in the job (LOW — no)

**File:** `analytics-service/services/okx_archive_fills_chain.py:254-256`; `analytics-service/services/okx_archive_fills.py:1005-1018`
**Issue:** One unparseable `created_at` makes `walk_cursor` return None. The chain then holds, but the
job takes `walk = "fresh"` and re-reads the newest four, spending applies. The chain and the job see
the same rows, so this needs the rows to change between the enqueue and the claim. It is theoretical
today.
**Fix:** Have `walk_cursor` signal "unreadable" distinctly, and have `_prepare` stop with a named class
instead of reading fresh.

### IN-05: The clamp flag lives for about one sync interval, and is never cleared on a strategy that left OKX (LOW — no)

**File:** `analytics-service/services/job_worker.py:3533-3543`; `analytics-service/services/binance_sync_flags.py:139-153`
**Issue:** The clamp is non-holding, so the cursor advances and the next clean OKX read clears
`okx_fills_reach_clamped`, while the span between the old seed and the floor stays unread unless the
archive chain fills it. That matches Binance D-09 and is by design. Separately, a strategy whose key
moved from OKX to another venue keeps a carried `okx_fills_reach_clamped: true` indefinitely, because
only an OKX read clears it.
**Fix:** None required. Optionally clear venue keys that do not match the key's current exchange
during the carry.

### IN-06: An exhausted `link_expired` with `cause=network` also holds 14 days (LOW — no; documented)

**File:** `analytics-service/services/okx_archive_fills_chain.py:106-114`; `docs/runbooks/okxarchivefills-backfill.md:98-103`
**Issue:** The chain reads the stop class only, so a download that failed on the network after its
retries is treated like a dead link and holds the cooldown. The runbook records this and it matches
VROB-02 as worded. Listed for completeness.

### IN-07: `deploy_fingerprint` proves the vocabulary shape, not the code (LOW — no; pre-run)

**File:** `analytics-service/scripts/okxbegin_probe.py:931-947`
**Issue:** The fingerprint is the exit codes plus four vocabulary sizes. A worker running an older or
edited copy with the same sizes produces the same line. This is the only check before a one-way live
read on the founder's credentials. It copies the `bybitreads_probe.py` precedent.
**Fix:** Add a short sha256 of the module's own source, `Path(__file__).read_bytes()`, to the line.

### IN-08: The probe keys fills by `tradeId` across instrument types, and measures every eligible OKX key (LOW — no; pre-run)

**File:** `analytics-service/scripts/okxbegin_probe.py:442, 657, 900-917`
**Issue:** `seen.setdefault(trade_id, ...)` and the stored band's `fills.setdefault(fill_id, ...)` key
fills by `tradeId`, which OKX makes unique per instrument only, so a collision undercounts rows and
can mark a stored fill "served" by a different fill. This is consistent with how the repo stores
`exchange_fill_id`, so the effect on verdict 5 (the only verdict that moves the floor) needs a
collision inside the 85-94-day band, which is unlikely. `run()` also measures every eligible OKX key
in the database, not only the founder's account. CONTEXT says that is the only OKX account today.
**Fix:** Optional: key by `(instId, tradeId)` in the walk. Record in the plan 06 SUMMARY how many keys
were measured.

### IN-09: A walk step's `before_anchor` spans re-name quarters earlier steps already read (LOW — no)

**File:** `analytics-service/services/okx_archive_fills.py:1027-1040`
**Issue:** In a `continued` step, a strategy whose anchor is newer than the step's oldest quarter gets
a `before_anchor` span from that quarter's start up to the anchor. The span covers quarters step 1
read and wrote. This is cosmetic, inside the operator-read result block.
**Fix:** Clip the span to the quarters this step read.

### IN-10: W14's apply-budget line cannot fail (LOW — no; test quality)

**File:** `analytics-service/tests/test_okx_archive_fills_walk.py` (W14, the two
`world.calls_of(fk.APPLY) - applies_before <= APPLY_BUDGET` lines); `analytics-service/tests/_okx_archive_fills_fakes.py:104-105`
**Issue:** The fake's default `STATUS` answer is `finished` with a live link, so neither W14 step POSTs
an apply and both deltas are 0. The budget line stays green whatever the job spends. The real controls
are covered elsewhere: W12 counts applies across claims, and the spend-guard arms pin one job per UTC
day. The cost is that W14's docstring claim "each step inside the apply budget" is not tested by W14.
**Fix:** In W14, set `world.answers[fk.STATUS] = fk.no_entry()` for the walk quarter, or assert the
delta is greater than 0 before asserting the upper bound.

---

_Reviewed: 2026-12-09T23:21:00Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: deep_

## Silent-failure hunt (pr-review-toolkit silent-failure-hunter, 2026-12-10, same diff), MEDIUM+ only

- **SFH-M1 [MEDIUM, data-integrity]** `okx_archive_fills_chain.py` `walk_cursor` / `walk_remaining`, used by `okx_archive_fills.py` `_prepare`. A derived `fills_apply` job narrowed with `fill_strategy_ids` (no `quarters`) is counted as a walk step. Its `over_cap_quarters` comes from the narrowed targets' anchors only, so once it is the newest done derived row it can empty or shrink the cursor, and the other strategies' older quarters are never read. Fix: skip rows with `metadata.fill_strategy_ids` set, as `quarters` rows are skipped, and report `walk="override"` when `inp.strategy_ids` is set. (Overlaps reviewer IN-02, raised to MEDIUM here.)
- **SFH-M2 [MEDIUM, data-integrity]** `okx_archive_fills.py` `_prepare`: `walk = "continued" if plan.read else "finished"`. A cursor that no longer meets the plan (anchors unreadable or moved later) reads `finished`; the job ends `done` through `nothing_to_read`, and that row erases the cursor, so the unread quarters are neither read nor named. Fix: a distinct walk value for a stale cursor, or carry the cursor forward in `over_cap_quarters`.
- **SFH-M3 [MEDIUM, not user-facing; apply budget]** `walk_cursor` returns None for both "no cursor" and "unreadable cursor". The chain holds on it; `_prepare` treats it as `walk="fresh"` and re-reads the newest four quarters, spending applies, including when a long-deferred step's cursor row ages past the 14-day window between chain and claim. Fix: distinguish unreadable from absent and do not read fresh on unreadable. (Overlaps reviewer IN-04 and WR-02.)

LOW/INFO from the hunt (recorded here only): the spend-guard hold and the walk hold share the `cooldown` verdict; `enqueued` is returned on a deduped conflict; an unnamed-failure loop re-chains daily without a day limit; a derived calibrate reads the cursor; the probe's shape-A error answer is one sample (its action is keep); `read_stored_band`'s broad except and its 1000-row page assumption; one `now_ms` per probe run.

## Round 1 routing (orchestrator, 2026-12-10)

Six MEDIUM findings, four tagged data-integrity (WR-01, WR-03, SFH-M1, SFH-M2). By the repo review rule a fixer round runs and fixes ALL MEDIUM+: WR-01, WR-02, WR-03, SFH-M1, SFH-M2, SFH-M3. LOW and INFO are not fixed.


## Round 2 (code review)

**Reviewed:** 2026-12-10T13:46:49Z at `09c40a28f` (round-1 fixes `f6a57262a..HEAD`; the full phase diff
`556b64c3b..HEAD` re-checked). **Depth:** deep. **Reviewer:** Claude (gsd-code-reviewer).

**Gates I ran myself.** All 11 phase test files from `analytics-service/` with `.venv/bin/python`:
`866 passed`. The full mypy gate quoted in `272-REVIEW-FIX.md` (`services/ routers/ models/ main.py
main_worker.py main_worker_healthz.py sentry_init.py`): `Success: no issues found in 151 source files`.
Only `test_okx_archive_fills_chain.py` and `test_okx_archive_fills_job.py` read
`okxarchivefills-backfill.md`, `WALK_STATES` or the key-choice wording. Both are in the run above.
Nothing under `src/__tests__` or `scripts/` reads them. No doc or code still uses `finished` as a walk
token. The `finished` hits that remain are OKX's own quarter state.

### Verdicts on round 1

| Finding | Verdict |
|---|---|
| WR-01 | **PARTIALLY CLOSED**: residual carried as WR-R2-01 below (MEDIUM, data-integrity: yes, conditional) |
| WR-02 | CLOSED |
| WR-03 | CLOSED |
| SFH-M1 | CLOSED |
| SFH-M2 | CLOSED for the empty-intersection case it described; a partial-overlap residual is recorded (LOW, below) |
| SFH-M3 | CLOSED in the job; in the chain the unreadable cursor is still silent (that is F1, rated LOW below) |

- **WR-01, partially closed.** The new predicate drops keys whose `sync_status` is in
  `NOT_WORKING_SYNC_STATUSES`, and `_read_account_keys` does select `sync_status`, so the filter does
  run in production. The trouble is what writes that column. Round 1 already noted that only the
  allocator poll writes it, and I re-measured. In `analytics-service` the only writer of
  `api_keys.sync_status` is `run_poll_allocator_positions_job` (`job_worker.py` ~18114-18357), which
  maps a failure to `revoked`, `rate_limited`, `error` or `sign_in_failed` and clears it again on DONE.
  On the frontend, `validate-and-encrypt` writes it at key creation and `rotate-secret` resets it to
  `idle`. A strategy `sync_trades` that OKX refuses writes nothing there. So the fix covers keys that
  are also polled as allocator keys and misses keys that are only strategy keys, which is the case
  round 1 traced. Details are in WR-R2-01.
- **WR-02, closed.** `_pinned_walk` takes the plan from the job's own `member_progress` on every
  re-claim. Re-running `plan_fill_quarters` with `remaining = read ∪ over_cap` reproduces the same
  `read`, because the newest four of that union are the quarters already read. Every apply POST is
  preceded by a result write (`_counted_apply`), so no apply is ever spent before the pin is stored. A
  first claim that the preflight breaker defers stores no block. Its next claim re-reads the cursor,
  but nothing was spent. `test_WR02_a_reclaimed_step_keeps_the_plan_it_started_with` ages the
  predecessor out between two claims and goes red without the fix.
- **WR-03, closed.** `_chain` now works out `fills_reach_anchor` as a flag and returns it only when
  `_walk_step_due` is False. The guard and the walk check are the same as before for strategies whose
  fills do not reach the anchor. The 4-case arm includes the spend-guard control. One side effect:
  every steady-state OKX sync now also does the `api_keys` and `compute_jobs` reads that the old early
  return skipped. A failed read propagates to the caller, which logs it and keeps the sync's outcome,
  so this is cost, not behaviour (INFO).
- **SFH-M1, closed.** `walk_remaining` and `walk_cursor` skip `fill_strategy_ids is not None`, and
  `_read_fills_input` sets `strategy_ids` under exactly that condition, so the two sides agree. An
  empty list stops `fill_strategy_ids_empty` and never becomes a `done` row.
- **SFH-M2, closed for the case raised.** An empty intersection now stops `walk_cursor_stale` instead
  of ending `done`. **Residual, partial overlap (LOW, not user-facing; data-integrity: no, delay
  only).** When the cursor and the current plan share some quarters but not all, the job reads the
  shared ones and writes `over_cap_quarters` from `derived` alone. The cursor quarters that are no
  longer derived appear nowhere in the result block, and an empty `over_cap` ends the walk.
  Recovery: those quarters are by construction ones that no current target's anchor reaches. If the
  departed target comes back (key reconnected, strategy unarchived), its earliest fill is not within 2
  days of its anchor (a walk reads newest first, so the dropped quarters are its oldest), and the chain
  starts a fresh read and re-walk once the 14-day window clears. So this is a delay, not a permanent
  gap. Optional fix: add the cursor quarters that are not derived to `unread_spans` with a reason
  `cursor_not_derived`, so they are at least named.
- **SFH-M3, closed in the job.** `walk_cursor` raises `WalkCursorUnreadable` and `_prepare` stops
  `walk_cursor_unreadable` before any decrypt. The "cursor ages out between chain and claim" case is
  covered by the pin on re-claims only. A FIRST claim that runs after the cursor row has left the
  window still reads fresh (the LOW confirmed below).

### The silent-failure hunt's round-2 items

- **F1, CONFIRMED in fact, DISPUTED to LOW** (not user-facing, not data-integrity).
  `_walk_step_due` does catch `WalkCursorUnreadable` and return False without a log. The chain then
  logs `holds (walk_not_due)`, or returns `fills_reach_anchor`, and there is no unreadable signal at
  all. But I could find no production path that produces an unreadable cursor:
  - Only this job writes `member_progress`, through `set_compute_job_progress`
    (`baseline.sql:11482`), which stores `p_progress` verbatim.
  - An oversized block fails `compute_jobs_metadata_size_bounded` (8192 bytes), so the RPC raises and
    leaves the previous block in place. It never stores a truncated one.
  - `info.over_cap_quarters` has been written on every result since Phase 259 (`5c0081f34`), so
    pre-272 `applied` rows parse.
  - A fenced no-op on the DONE write leaves the earlier `waiting` block, and that reads as no cursor
    (`outcome != applied`), not as unreadable.
  - PostgREST `created_at` values parse with `fromisoformat`.

  The hold is also exactly the pre-fix behaviour, and once the row leaves the window a fresh read
  re-walks. Worth one log line when the fixer is next in the file. No fix round is needed for it.
- **F2, CONFIRMED in substance, one detail corrected; MEDIUM, operator-facing (user-facing: no;
  data-integrity: no).** Carried as WR-R2-02 below.
  - The two stops raised in `_prepare` (`walk_cursor_unreadable`, `walk_cursor_stale`) fire before
    `result["info"]` is seeded, so the stored block has `stop_class: invalid_input` and `info: None`.
  - `last_error` is the bare `okx_archive_rebuild: invalid_input`.
  - The reason exists only in `_invalid`'s `logger.warning("okx_archive_rebuild: invalid_input
    reason=%s")`, which carries no job or key id.
  - **Correction:** `main_worker.main` runs one `dispatch_loop`, so within one replica the next line
    is `Job <id> failed (permanent): okx_archive_rebuild: invalid_input`, and the job id can be
    recovered from it. That rests on a single dispatch loop per replica. The replica count is set in
    the Railway dashboard, not in `railway.toml`, so I could not measure it.
  - The convention of logging the reason without storing it predates this phase (about 15 `_invalid`
    reasons share it). What is new is that these two reasons fire on CHAIN-enqueued jobs, unattended
    and repeatedly, and the runbook (section 14) tells the operator to read `reason=` from the log.
- **LOW: calibrate stops on a stale cursor. CONFIRMED, LOW.** A derived `fills_calibrate` reads the
  cursor (`_prepare` gates on `quarters`/`strategy_ids` only) and so stops `walk_cursor_stale`. A
  calibrate is operator-run, and passing `quarters` gets past it.
- **LOW: a first claim can read fresh if the cursor ages out before that claim. CONFIRMED, LOW.** The
  chain can enqueue with `p_run_at` 01:50 the next day. If the cursor row crosses the 14-day cutoff
  in that gap, the first claim reads fresh and the walk restarts from the newest four. It is still
  one job and inside one job's budget, so this is wasted spend, not a breach.
- **LOW: the healthy-key choice flaps with `sync_status`. CONFIRMED, LOW.** If a lower-id key's
  status changes between two sibling syncs, the two name different keys and the unique index no
  longer collapses them. The spend guard still serialises anything that is not truly concurrent.
  The remaining window is two chains reading the guard before either inserts while the status flips
  in between, which is narrower than the round-1 race.

### Judgement: a stale cursor failing `invalid_input` every day

**Acceptable, not a defect in itself. The operator-signal problem belongs to WR-R2-02.** What I measured:
- **Spend:** zero. The stop comes before `_allocator_key_preflight`, so no key is decrypted and OKX
  is not called.
- **Bound:** `invalid_input` is in `_UNANSWERED_STOP_CLASSES`, so the failed rows never count toward
  the cooldown. The cursor row stays the newest `done` derived read, so the chain enqueues again each
  UTC day, and the spend guard holds the rest of that day. That gives at most about 13
  `failed_final` rows per account, until the cursor row leaves the window and a fresh read starts.
  The old behaviour (`done` + `nothing_to_read`) held about 14 days and then started the same fresh
  read. The new one recovers on the next daily step if the cause was temporary, which the old one
  never did.
- **User exposure:** none. The chain enqueues with `p_strategy_id: None`, so
  `get_user_compute_jobs` (joined on strategy and portfolio) never returns these rows. The factsheet
  and sync surfaces also filter on `FACTSHEET_CHAIN_KINDS`, which does not include
  `okx_archive_rebuild`.
- **Health and admin surfaces:** nothing counts failed jobs by kind or raises an alert on them. I
  found no `failed_final` counter in `routers/`, the worker, the prober or `src/app/api/admin`, and no
  Sentry capture on a returned FAILED. The only surface is the admin compute-jobs table
  (`src/app/(dashboard)/admin/compute-jobs/page.tsx`), which lists them in red, and they are deleted
  after 90 days. A FAILED result does not touch `api_keys`.
- **How often it fires, said plainly:** the common triggers are ordinary product actions. The usual
  ones are archiving a strategy or disconnecting its key while the walk still has quarters left that
  only that strategy needed (`_discover_targets` drops archived strategies and those on
  disconnected keys). A changed anchor is rarer: `derive_broker_dailies` upserts before it deletes
  stale days, so a first day can move later but does not disappear in between. In the departed case
  there is nothing to fix. The stop is noise that clears itself.
- **What is wrong** is the label and the runbook. These rows share `invalid_input` with a malformed
  operator enqueue and carry no reason (WR-R2-02). Section 14 of the runbook says "fix the cause (an
  unreadable result block, a missing `csv_daily_returns` row)" and never names the commonest, benign
  cause, so an operator may chase a non-problem for up to 13 days. That gap is part of WR-R2-02's
  fix.

### New findings

#### WR-R2-01: WR-01's working-key filter cannot see a strategy-only key OKX refuses, so the stall it targeted survives for those keys (MEDIUM, user-facing / data-integrity: yes, conditional; completeness of older fills, no corruption)

**File:** `analytics-service/services/okx_archive_fills_chain.py:395-414`; writers at
`analytics-service/services/job_worker.py:18114-18357` (`run_poll_allocator_positions_job`)
**Issue:** `working_ids` excludes `error`, `sign_in_failed` and `revoked`. Only the allocator poll
writes those statuses, and only for keys it polls. Take a lower-id OKX key of the account that is
only a strategy key (not in an allocator book) and that OKX now refuses, for example because the
user deleted the API key at OKX without disconnecting it here. That key keeps its creation-time
`sync_status`, still reads as working and is still chosen. The rest of round 1's trace is unchanged
code:
- the job raises at the venue (`_check_account` → ccxt `AuthenticationError`);
- `classify_exception` writes an unprefixed `last_error`;
- `_counts_toward_cooldown` ignores that row;
- the chain names the same key the next day.

So the account's archive backfill never runs for every strategy on it, which goes against the
founder rule that a dead key affects only itself. The new arms cover only `sync_status` values
written by hand, so they cannot catch this.
**Fix:** Make the refusal visible to the chain from rows it already reads. In the fills job, catch
the venue auth or permission refusal on the job key and stop with a named class (for example
`job_key_refused`, a prefixed `last_error`). In `_chain`, leave out of `working_ids` any key that has
a `job_key_refused` archive row in the 14-day window it already reads (`recent_fills_apply_rows`
plus `api_key_id` in the select). The choice still depends only on rows, so the dedupe holds, and
the next sync falls through to the next working key or to the syncing key. Add an arm with a
lower-id key whose last archive job ended `job_key_refused` and assert the enqueue moves to the
sibling. If that is out of scope, record the limit in the runbook, section 2, and in the phase
SUMMARY instead.

#### WR-R2-02: the new `invalid_input` stops are unattributable on every stored surface, and the runbook misroutes their commonest cause (MEDIUM, user-facing / data-integrity: no; operator-facing). Same facts as the hunt's F2, kept under one id

**File:** `analytics-service/services/okx_archive_fills.py:1050-1071`;
`analytics-service/services/okx_archive_job.py:497-501` (`_invalid`);
`docs/runbooks/okxarchivefills-backfill.md:623-630`
**Issue:** See F2 above. Each stale-cursor episode gives up to about 13 rows reading
`okx_archive_rebuild: invalid_input` with `info: None`. On the admin page they cannot be told apart
from a malformed manual enqueue. The reason survives only in worker logs, which have their own
retention, and the runbook sends the operator to "fix the cause" without naming the benign one.
**Fix (minimal, no new state):**
- Carry the fixed literal in the stop's detail, for example `raise _FillsStop("invalid_input",
  "walk_cursor_stale")` or an `_invalid` variant that sets `detail`. Then `last_error` reads
  `okx_archive_rebuild: invalid_input walk_cursor_stale`. The reason codes are module literals, so
  the comment in `_invalid` about not storing them does not apply to them. `_counts_toward_cooldown`
  splits on the first token, so the cooldown stays the same.
- Add the job id to the `_invalid` warning.
- In section 14, name "a strategy archived, or its key disconnected, mid-walk" as the usual and
  self-clearing cause of `walk_cursor_stale`.

### Recorded only (LOW / INFO, not booked)

- **LOW:** SFH-M2's partial-overlap residual (above).
- **LOW:** F1 (above).
- **LOW:** a stale cursor makes `step_due` True, so for the whole stale period every OKX strategy sync
  on the account skips `fills_reach_anchor` and calls the enqueue (deduped, then held by the guard).
  This is noise only.
- **INFO:** the docstring of `chain_okx_archive_fills` still says "on the syncing OKX key". The key
  has been the account's canonical key since 272-02.
- **INFO:** runbook line ~110 ("no `quarters` override") does not mention that a `fill_strategy_ids`
  row is also skipped as a cursor. Section 14 and the module docstrings do.
- **INFO:** after WR-03, steady-state syncs do two extra reads (above).

### Round 2 tally

MEDIUM+: **WR-R2-01** (data-integrity: yes, conditional) and **WR-R2-02** (operator-facing; user-facing
and data-integrity: no). No HIGH or CRITICAL. Of the six round-1 MEDIUMs, five are closed and WR-01 is
partially closed (its residual is WR-R2-01). The fixes introduced no regression in behaviour that I
could find: the test suite and mypy are green, and each fix's arm goes red on the pre-fix code according
to the fixer's protocol, which I did not re-run.

_Reviewed: 2026-12-10T13:46:49Z · Reviewer: Claude (gsd-code-reviewer) · Depth: deep_

## Round 2 (silent-failure hunt), MEDIUM+ only

SFH-M1, M2 and M3 are closed in the paths they named. `WalkCursorUnreadable` cannot escape: the chain catches it in `_walk_step_due`, `_prepare` turns it into a named stop, and the sync seam wraps the chain in `logger.exception`.

- **SFH-R2-F1 [MEDIUM per the hunt, data-integrity conditional; the reviewer rates it LOW]** `okx_archive_fills_chain.py` `_walk_step_due`: `except WalkCursorUnreadable: return False` logs nothing, so a hold on an unreadable cursor reads exactly like a healthy `walk_not_due` cooldown, and the runbook's "read the stop's reason in the worker log" has no line to read. Fix: a WARNING with the strategy id and a closed reason token, no row content.
- **SFH-R2-F2 [MEDIUM, operator-facing, not user-facing]** = reviewer WR-R2-02. The new `invalid_input` stops carry no job or key id in the log line and no reason in the result block (`info: None`).

LOW (recorded here only): a derived calibrate stops on a stale or unreadable cursor; the first claim still reads the cursor live, so a cursor ageing out before the first claim reads fresh; the healthy-key choice follows `sync_status`, which flaps; `_QUARTER_TAG_RE` with `$`; an extra read per `_chain` call.

## Round 2 routing (orchestrator, 2026-12-10)

WR-R2-01 is a data-integrity MEDIUM, so a second fixer round runs and fixes ALL MEDIUM+: WR-R2-01, WR-R2-02 (= SFH-R2-F2), and SFH-R2-F1 (disputed as LOW by the reviewer; fixed anyway because the hunt rated it MEDIUM and the fix is one log line). The stale-cursor daily `invalid_input` behaviour is accepted: both reviewers found it spends nothing, is bounded at about 13 rows per account, and is invisible to users. LOW and INFO are not fixed.

## Round 3 (code review)

**Reviewed:** 2026-12-10T14:17:43Z at `410d5cccd`. Scope: the round-2 fixes, `7df8cb6b3..HEAD` over
`analytics-service` and `docs`. That is 5 files: `okx_archive_fills.py`, `okx_archive_fills_chain.py`,
their two test files and the runbook.
**Depth:** deep. **Reviewer:** Claude (gsd-code-reviewer).

**Gates I ran myself**, from `analytics-service/` with `.venv/bin/python`:
- All 16 `tests/test_okx_archive*.py` files: `1042 passed, 2 warnings`.
- The CI strict mypy list (`services/ routers/ models/ main.py main_worker.py main_worker_healthz.py
  sentry_init.py`, `--strict --follow-imports=silent`): `Success: no issues found in 151 source files`.
- I did not re-run the fixer's RED runs, because this review may not edit source. The arms do
  discriminate when read: the every-key-refused arm expects the higher-id syncing key, so a
  `min(working_ids)` fallback would fail it.

### Verdicts on round 2

| Finding | Verdict |
|---|---|
| WR-R2-01 | **CLOSED** (residual limits recorded as LOW below) |
| WR-R2-02 (= SFH-R2-F2) | **CLOSED** |
| SFH-R2-F1 | **CLOSED** |

- **WR-R2-01, closed.**
  - **The class.** `job_key_refused` is in `FILLS_STOP_CLASSES` and not in the rebuild's
    `STOP_CLASSES`. `okx_archive_job.py` and its tests are untouched by the diff, and
    `test_fills_stop_classes_closed` still asserts `not FILLS_STOP_CLASSES & STOP_CLASSES`. So
    CONTEXT's out-of-scope line ("any change to the rebuild modes' contract (`MODES`, `STOP_CLASSES`
    ...)") holds.
  - **The cooldown.** `job_key_refused` is in `_UNANSWERED_STOP_CLASSES`, so a refused row never
    starts the account-wide cooldown. The binding test now asserts the exact set,
    `(TRANSIENT_STOP_CLASSES | FILLS_TRANSIENT_STOP_CLASSES) - {link_expired} | {invalid_input,
    job_key_refused}`, plus `job_key_refused in FILLS_STOP_CLASSES`. Both are correct.
  - **The refactor.** `_counts_toward_cooldown` through `_named_stop_class` gives the same result as
    before for every status: in flight or `done` counts; `failed_final` counts only when it carries
    a prefixed class outside the set; anything else does not count.
  - **Where the refusal is caught.** `_okx_bills_fetch_with_backoff` re-raises anything that is not a
    rate limit, so the ccxt exception reaches the new `except` unchanged. `_check_account`'s own
    `_Stop`s (`account_mismatch`, `perm_not_read_only`) are not ccxt types and pass through.
    `RateLimitExceeded`, `DDoSProtection` and `InvalidNonce` (50102) are `NetworkError`, not
    `ExchangeError`, so they still reach the handler's own branch or propagate.
  - **Nothing is lost by catching it.** I found no `api_keys` stamp on a dispatcher-level
    `AuthenticationError` (`job_worker.py` ~21936 only runs `classify_exception`).
  - **Two side benefits.** A 50119 used to classify `unknown` and retry. It also stored up to 500
    characters of raw venue body in `last_error`. Now it is one permanent row carrying a closed class
    name.
- **The canonical choice.**
  - `refused_ids` comes from the same `recent` rows, now selected with `api_key_id`, and is
    subtracted from `working_ids`. When nothing usable is left, the fallback is the syncing key.
  - The chain runs only after a clean fills read (`job_worker.py` ~3994: not `_fills_read_skipped`,
    not `phase2_failed`, not `_fills_incomplete`), so the fallback key is one OKX accepted for a
    private read moments earlier. **Every key excluded does not stall the account.**
  - A single-key account whose key was refused once falls back to that same key and retries on the
    next UTC day.
  - A truly dead key cannot be the fallback, because its own sync fails and never chains.
  - The one loop I found is a key whose sync passes but whose `account/config` is refused. That gives
    one failed row per UTC day, one `account/config` call and zero applies, bounded by the spend
    guard. I judge it acceptable (LOW R3-L2).
- **The 50119 match.**
  - **What it matches.** ccxt 4.5.85's OKX `handle_errors` raises `ExchangeError(self.id + ' ' +
    body)` for an unmapped top-level `code`. So `str(exc)` holds OKX's raw body, and
    `'"code":"50119"'` matches its top-level code.
  - **Can it misfire?** I see no path:
    - The `try` wraps one `account/config` call.
    - The per-item field is `"sCode":"50119"`, which does not contain `"code"` (the character
      before `Code` is `s`, not a quote).
    - The response's `data` carries no `code`.
    - Matching is case-sensitive.
  - **Robustness.** It depends on OKX sending compact JSON (no space after the colon). If that ever
    changes, the miss falls back to the pre-fix behaviour (an unnamed failure), not to a wrong stop
    (INFO R3-I1).
  - **A non-JSON 401.** It falls through to ccxt's HTTP-status mapping and arrives as an
    `AuthenticationError`, so it is caught anyway.
- **WR-R2-02, closed.**
  - `_walk_stop` returns `_Stop("invalid_input", reason)`, and `_error_text` makes it
    `okx_archive_rebuild: invalid_input <reason>`.
  - `_named_stop_class` and `_counts_toward_cooldown` read `split(None, 1)[0]`, so the cooldown still
    sees `invalid_input`. The new param `invalid_input_with_a_reason_rechains` pins that.
  - The three walk reasons are module literals, and the log line carries the job id.
  - No exact-match reader of the bare `okx_archive_rebuild: invalid_input` exists outside the
    Python tests: none in `src/`, `scripts/` or `supabase/`. The remaining bare-string asserts are for
    non-walk `_invalid` reasons, which are unchanged.
- **SFH-R2-F1, closed.** On `WalkCursorUnreadable`, `_walk_step_due` logs `okx archive fills chain:
  strategy %s holds (walk_cursor_unreadable)`. Its arguments are the strategy id (the same id every
  other chain log line carries) and a constant token, with no row content. The arm plants a marker in
  the stored row and asserts that the marker is absent from `caplog.text`.

### New findings

No MEDIUM, HIGH or CRITICAL finding. Everything below is recorded only (LOW/INFO, not booked, per the
repo rule).

- **R3-L1 (LOW; user-facing / data-integrity: no; apply budget only).** When every working key is
  excluded, the fallback is "whichever key is syncing". Two sibling syncs then name different keys,
  and the in-flight unique index no longer collapses them. Only the spend guard serialises them, and
  that leaves the read-before-insert race open. It is the same class and the same window as round 2's
  `sync_status` flap LOW. `min(working_ids)` would make it deterministic, but it would trade away
  liveness: the syncing key is the one just proven live.
- **R3-L2 (LOW; no).** A refusal that is account-level or worker-level, not key-level, still reads as
  `job_key_refused` and marks each key in turn. ccxt maps the following at `account/config` to
  `AuthenticationError`, `PermissionDenied` or `AccountSuspended`:
  - account-level: 50007 account blocked, 50008 user does not exist, 50009 suspended during
    liquidation, 51733 risk control;
  - worker-level: 50110 IP.

  With nothing usable left, the fallback is retried once per UTC day at one call and zero applies.
  A transient one (50009) keeps a healthy key passed over for 14 days, and a sibling or the fallback
  still carries the job. The `job_key_refused` label overstates these cases, which is cosmetic.
- **R3-L3 (LOW; operator-facing).** Runbook drift.
  - Section 4, about line 127, says "A named permanent stop ... ends that job `failed_final` and
    starts the account's 14-day chain cooldown". `job_key_refused` is permanent and does not start it.
    Neither does `invalid_input`, but that inaccuracy predates this round.
  - The stop-class list (about lines 469-477) does not name `job_key_refused`. An operator who sees
    it on the admin page and turns to that list will not find it; section 2 is the only place that
    explains it.
  - The predicate's lead sentence (about lines 69-71) still says "the syncing key only when no key of
    the account is working", without the refusal clause.
- **R3-I1 (INFO).** The 50119 match was tested only against a fake shaped like ccxt's message.
  - The local venv runs ccxt 4.5.85, while `requirements.txt` pins `ccxt==4.5.89`. So the fixer's
    statement that "ccxt leaves 50119 a plain `ExchangeError`" was measured on a version production
    does not run.
  - Either mapping still yields `job_key_refused`: the `isinstance` arm or the text arm catches it.
    So this is a measurement-provenance note, not a defect.
- **R3-I2 (INFO).** Timing the runbook glosses over.
  - The refused row is `updated_at` today, so the spend guard holds the account for the rest of that
    UTC day. The sibling takes over on the next UTC day, not on "the next sync".
  - Nothing writes `sync_status` for a strategy-only key. So a dead key becomes canonical again each
    time its row leaves the 14-day window: one more refused row and a one-day delay, about every 14
    days.
- **R3-I3 (INFO).** Docstrings now contradict the code.
  - `_Stop` says its detail holds "dates and counts only", and `_FillsStop` says "counts and days
    only". Both now carry a reason literal or a ccxt class name.
  - `_invalid`'s comment ("logged, not stored") is now false for the walk reasons.
  - `_walk_stop`'s docstring explains the exception, and the values are closed literals, so nothing
    leaks.
- **R3-I4 (INFO).** The SFH-R2-F1 WARNING fires before the `fills_reach_anchor` return. So a sync
  whose verdict is `fills_reach_anchor` (not a hold) still logs "holds (walk_cursor_unreadable)", and a
  `walk_not_due` hold logs two "holds" lines. This is cosmetic, and round 2 found no production path to
  an unreadable cursor.
- **R3-I5 (INFO; test quality).**
  - `test_WR_R2_01_any_other_venue_error_at_the_account_check_is_not_a_refused_key` asserts only an
    absence (no `job_key_refused`, no apply). It does not assert that the error still classifies as
    before.
  - No arm puts a refused row just outside the 14-day window. The window is the query's own
    `created_at` filter, which the chain fakes stand in for.
- **R3-I6 (INFO; style).** `counting =[r for r in recent ...]` in `_chain` is missing a space. No Python
  linter runs in CI, so nothing fails.

### Round 3 tally

MEDIUM+: **none**. WR-R2-01, WR-R2-02 and SFH-R2-F1 are closed. I found no regression in behaviour:
1042 tests and strict mypy are green. The rebuild's `STOP_CLASSES` and result contract are unchanged.
The cooldown still reads the first token, and the new WARNING carries no row content. Recorded only:
R3-L1, R3-L2 and R3-L3 (LOW), and R3-I1 to R3-I6 (INFO).

_Reviewed: 2026-12-10T14:17:43Z · Reviewer: Claude (gsd-code-reviewer) · Depth: deep_

## Round 3 (silent-failure hunt), MEDIUM+ only

WR-R2-01, WR-R2-02 and SFH-R2-F1 are closed in the paths they named. A network-class error cannot read as refused (ccxt's network classes are not `ExchangeError`); the 50119 match can only hit the top-level code. OKX's own error table (docs-v5, fetched 2026-12-10) confirms 50119 = "API key doesn't exist".

- **SFH-R3-M1 [MEDIUM, data-integrity, conditional]** `okx_archive_fills.py` `_read_and_gate` / `_KEY_DOES_NOT_EXIST`: only 50119 is matched by code. A key refusal OKX answers with another code ccxt maps to plain `ExchangeError` (50100 "API frozen") still fails unnamed, so the lowest-id working key keeps carrying a doomed job daily and the account's backfill stalls (the WR-R2-01 class, narrowed).
- **SFH-R3-M2 [MEDIUM, operator-facing]** `okx_archive_fills_chain.py` `_chain`: when every working key is `job_key_refused`, the fallback to the syncing key is silent and returns `enqueued` like a healthy enqueue.
- **SFH-R3-M3 [MEDIUM, conditional user-facing delay]** the 14-day pass-over of a refused key holds even after the user fixes it (an IP whitelist, a transient account suspension). It can steer the walk onto a sibling that stops `perm_not_read_only` and starts the account cooldown: a backfill delay of up to about 28 days, self-clearing.

LOW/INFO (recorded here only): `AccountSuspended` and proxy 401/407 also read as a key refusal; the 50119 literal assumes compact JSON; the refusal detail drops the numeric code; a refused claim-2 job's sibling restarts the per-job apply count; concurrent sibling syncs race on `recent`; double warning per walk stop; stale `_Stop.detail` docstring.

## Round 3 routing (orchestrator, 2026-12-10)

Three rounds are spent. The code reviewer found no MEDIUM in round 3; the hunt's three MEDIUMs are survivors. By the repo rule only user-facing or data-integrity survivors of three rounds are routed to a phase: SFH-R3-M1 (data-integrity) and SFH-R3-M3 (user-facing delay) are booked together in `TODOS.md` as `[272-ARCHIVE-KEY-REFUSAL-RESIDUALS]` with SFH-R3-M2 (operator-facing) folded in, owner the next phase that touches `okx_archive_fills_chain.py` or `_read_and_gate`. Not fixed here. LOW and INFO are not booked.
