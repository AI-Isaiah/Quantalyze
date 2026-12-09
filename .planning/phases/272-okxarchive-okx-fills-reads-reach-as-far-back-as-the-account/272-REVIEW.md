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
