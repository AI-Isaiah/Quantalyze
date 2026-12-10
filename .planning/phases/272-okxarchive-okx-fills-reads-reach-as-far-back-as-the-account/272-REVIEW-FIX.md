---
phase: 272-okxarchive-okx-fills-reads-reach-as-far-back-as-the-account
fixed_at: 2026-12-10T00:00:00Z
review_path: .planning/phases/272-okxarchive-okx-fills-reads-reach-as-far-back-as-the-account/272-REVIEW.md
iteration: 1
findings_in_scope: 6
fixed: 6
skipped: 0
status: all_fixed
---

# Phase 272: Code Review Fix Report (round 1)

**Fixed at:** 2026-12-10
**Source review:** `272-REVIEW.md` (code reviewer WR-01..WR-03, silent-failure hunt SFH-M1..SFH-M3)
**Iteration:** 1

**Summary:**
- Findings in scope: 6 (every MEDIUM; no LOW or INFO item was touched)
- Fixed: 6
- Skipped: 0

**The mechanism for SFH-M2, SFH-M3 and WR-02 (asked for by the coordinator).** Two small pieces close
all three, with no new job state and no change to the stop-class contract:

1. **Unreadable or stale cursor = a named stop.** `walk_cursor` raises `WalkCursorUnreadable` for a
   stored result it cannot read (only a real no-cursor answers None), and `_prepare` stops
   `invalid_input` (log reasons `walk_cursor_unreadable`, `walk_cursor_stale`) before any key is
   decrypted. The chain still holds on an unreadable cursor. This closes SFH-M3 (no fresh read over a
   cursor it cannot read) and SFH-M2 (a cursor the plan no longer derives no longer ends `done`, so it
   no longer erases the walk).
2. **The cursor is read on a job's first claim only.** On a re-claim `_prepare` takes the quarter plan
   from the job's own stored `member_progress` (`info.walk` `fresh` or `continued`, `quarters` and
   `info.over_cap_quarters`; `_pinned_walk`). This closes WR-02 (one job cannot switch plans across
   claims) and also covers the "cursor row ages out between chain and claim" case of SFH-M3.

Consequence recorded here: `info.walk` `finished` is no longer emitted by anything, so it left
`WALK_STATES` (a cursor with nothing left to read is now the stale-cursor stop).

**Proof protocol.** For each finding the fixed source files were byte-backed up (scratchpad), the
committed pre-fix source was `cp`'d over them, the new arms were run (RED), the backup was `cp`'d back
and `cmp` confirmed byte equality, and the arms were run again (GREEN). Verification ran in the
isolated worktree on branch `gsd/phase-272-okxarchive`, from `analytics-service/` with the repo venv.

## Fixed Issues

### SFH-M1: a `fill_strategy_ids`-narrowed read was counted as a walk step (also IN-02)

**Files modified:** `analytics-service/services/okx_archive_fills_chain.py`,
`analytics-service/services/okx_archive_fills.py`,
`analytics-service/tests/test_okx_archive_fills_chain.py`,
`analytics-service/tests/test_okx_archive_fills_job.py`, `docs/runbooks/okxarchivefills-backfill.md`
**Commit:** 26145f259
**Applied fix:** `walk_remaining` and `walk_cursor` skip a done derived row whose metadata carries
`fill_strategy_ids`, exactly as they skip a `quarters` row. `_prepare` no longer reads the cursor for a
narrowed read and reports `info.walk` `override`.
**Arms:** W22 (chain, `test_walk_and_spend_guard[W22_a_narrowed_read_between_steps_keeps_the_walk]`) and
W23 (job, `test_W23_a_narrowed_read_reports_override_and_ignores_the_cursor`).
**RED:** `2 failed, 183 deselected` (both arms named in the FAILED lines).
**GREEN:** `2 passed, 183 deselected`.

### SFH-M3: an unreadable cursor read as "no cursor", so the job re-read the newest four (also IN-04)

**Files modified:** `analytics-service/services/okx_archive_fills_chain.py`,
`analytics-service/services/okx_archive_fills.py`,
`analytics-service/tests/test_okx_archive_fills_chain.py`,
`analytics-service/tests/test_okx_archive_fills_job.py`
**Commit:** e85227eec
**Applied fix:** new `WalkCursorUnreadable`. `walk_remaining` and `walk_cursor` raise it for a stored
result or `created_at` they cannot read (`member_progress` or `info` not a mapping, `over_cap_quarters`
not a list, a tag not `YYYY-Qn`, an unparseable `created_at`) and answer None only for a real no-cursor
(non-applied outcome, empty `over_cap_quarters`). The chain's new `_walk_step_due` treats it as "not
due" (still holds). `_prepare` turns it into `invalid_input` before any key is decrypted.
**Arms:** `test_SFH_M3_unreadable_is_not_absent` (7 params over the existing malformed-block table, two of
which stay None), `test_SFH_M3_an_unparseable_created_at_is_unreadable` and the job arm
`test_SFH_M3_an_unreadable_cursor_stops_by_name_and_never_reads_fresh` (no venue call, no decrypt).
**RED:** `7 failed, 2 passed, 185 deselected`.
**GREEN:** `9 passed, 185 deselected`.

### SFH-M2: a stale cursor ended `done` through `nothing_to_read` and erased the walk

**Files modified:** `analytics-service/services/okx_archive_fills.py`,
`analytics-service/tests/test_okx_archive_fills_job.py`, `docs/runbooks/okxarchivefills-backfill.md`
**Commit:** 657b0942a
**Applied fix:** a cursor whose quarters the plan no longer derives (anchors unreadable or moved later)
stops `invalid_input` (`walk_cursor_stale`) before any key is decrypted, so no `done` row replaces the
cursor. The unused `finished` token left `WALK_STATES`; the runbook documents both stops.
**Arms:** `test_W10_a_stale_cursor_stops_by_name_and_never_ends_the_walk` (rewritten from the old
quiet-finish arm) and the stale leg of `test_a_calibrate_writes_the_walk_token_and_is_never_a_cursor`.
**RED:** `2 failed, 192 deselected` (both assert `DONE == FAILED`).
**GREEN:** `2 passed, 192 deselected`.
**Human check:** this reverses an earlier deliberate choice (W10 said a stale cursor "must end the
walk quietly"). The stop re-chains daily with no apply spent until the cursor row leaves the 14-day
window, then a fresh read starts; confirm that noise is acceptable for a legitimately finished history
whose strategy was archived mid-walk.

### WR-02: the cursor and the quarter plan were re-derived on every claim

**Files modified:** `analytics-service/services/okx_archive_fills_chain.py`,
`analytics-service/services/okx_archive_fills.py`,
`analytics-service/tests/test_okx_archive_fills_walk.py`,
`analytics-service/tests/test_okx_archive_fills_job.py`, `docs/runbooks/okxarchivefills-backfill.md`
**Commit:** 64f6069c4
**Applied fix:** `_pinned_walk` reads the job's own stored `member_progress` on a re-claim and
`_prepare` uses it instead of the cursor (`fresh` pins no cursor; `continued` pins the quarters read plus
the ones left; a `continued` block that cannot be read stops `invalid_input`, `walk_pin_unreadable`).
`parse_quarter_tags` is the one tag parser, shared with `walk_remaining`.
**Arms:** `test_WR02_a_reclaimed_step_keeps_the_plan_it_started_with` (chain plus job on one fake
database: step 2 defers, the predecessor ages out of the window, the re-claim must still read exactly
`2025-Q3` with applies inside `APPLY_BUDGET`) and
`test_WR02_a_reclaim_takes_its_plan_from_its_own_stored_block`.
**RED:** `2 failed, 194 deselected` (the walk arm shows `['2025-Q4', ...] == ['2025-Q3']`).
**GREEN:** `2 passed, 194 deselected`.

### WR-03: an override read near the anchor ended the walk, against what the docs said

**Files modified:** `analytics-service/services/okx_archive_fills_chain.py`,
`analytics-service/tests/test_okx_archive_fills_chain.py`, `docs/runbooks/okxarchivefills-backfill.md`
**Commit:** 2acf37337
**Applied fix:** `_chain` computes the earliest-fill reach as a flag, reads the account's recent
`fills_apply` rows first, and returns `fills_reach_anchor` only when no walk step is due. A due step
falls through to the spend guard and the enqueue. The module docstring and runbook section 2 name the
exception, so the two sentences the reviewer flagged ("an override never ends or redirects the walk")
are now true. Runbook section 14 restores "newest first" for manual override reads.
**Arms:** `test_WR03_a_due_walk_step_outranks_fills_reaching_the_anchor` (4 params: due step enqueues,
finished walk and no walk still answer `fills_reach_anchor`, a step held by the spend guard still holds).
**RED:** `2 failed, 2 passed, 196 deselected` (the due-step arm and the spend-guard arm; the two controls
stay green).
**GREEN:** `4 passed, 196 deselected`.

### WR-01: the canonical enqueue key was not proven healthy

**Files modified:** `analytics-service/services/okx_archive_fills_chain.py`,
`analytics-service/tests/test_okx_archive_fills_chain.py`, `docs/runbooks/okxarchivefills-backfill.md`
**Commit:** 41e1b9843
**Applied fix:** the canonical key is the lowest id among keys that read connected AND whose
`sync_status` is not in `services.allocator_equity_derive.NOT_WORKING_SYNC_STATUSES` (`revoked`,
`sign_in_failed`, `error`: the repo's own not-working set, twin of `working_holder_predicate`;
`rate_limited` stays working). With no working key it falls back to the syncing key. Runbook section 2
records the `perm_not_read_only` interaction.
**Arms:** `test_WR01_the_canonical_key_skips_a_key_whose_last_sync_failed` (`error`, `sign_in_failed`;
`rate_limited` is the green control) and
`test_WR01_with_no_working_key_the_syncing_key_carries_the_job`.
**RED:** `3 failed, 1 passed, 200 deselected` (the control is the one pass).
**GREEN:** `4 passed, 200 deselected`.

## Skipped Issues

None. LOW and INFO items (IN-01 to IN-10 and the hunt's LOW list) were not touched, as instructed.

## Gates (run from `analytics-service/`, isolated worktree, before the final commit)

- `.venv/bin/python -m pytest tests/test_okx_archive_fills_chain.py tests/test_okx_archive_fills_job.py tests/test_okx_archive_fills_apply.py tests/test_okx_archive_fills_walk.py tests/test_okx_archive_floor_readers.py -q -p no:cacheprovider`: `212 passed`.
- `.venv/bin/python -m mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py`: `Success: no issues found in 151 source files`.

---

_Fixed: 2026-12-10_
_Fixer: Claude (gsd-code-fixer)_
_Iteration: 1_

## Round 2

**Fixed at:** 2026-12-10
**Source review:** `272-REVIEW.md`, sections `Round 2 (code review)`, `Round 2 (silent-failure hunt)` and `Round 2 routing`
**Iteration:** 2

**Summary:**
- Findings in scope: 3 (WR-R2-01, WR-R2-02 = SFH-R2-F2, SFH-R2-F1; no LOW or INFO item was touched)
- Fixed: 3
- Skipped: 0

**Proof protocol.** For each finding the fixed source files were byte-backed up to the scratchpad, the
committed pre-fix source was written over them (`git show HEAD:<path>` redirected into the file), the
new arms were run (RED), the backup was `cp`'d back and `cmp` confirmed byte equality, and the arms
were run again (GREEN). No `git checkout`, `restore`, `reset` or `stash` was used. Verification ran in
the isolated worktree on branch `gsd/phase-272-okxarchive`, from `analytics-service/` with the repo venv.

### WR-R2-01: a strategy-only key OKX refuses stayed the canonical enqueue key

**Files modified:** `analytics-service/services/okx_archive_fills.py`,
`analytics-service/services/okx_archive_fills_chain.py`,
`analytics-service/tests/test_okx_archive_fills_chain.py`,
`analytics-service/tests/test_okx_archive_fills_job.py`, `docs/runbooks/okxarchivefills-backfill.md`
**Commits:** db8e3d834, then ffc16ad9b (follow-up, below)
**Applied fix:** the fills job wraps its account check (`_check_account`, the first venue call) and stops
`job_key_refused <ccxt class>` (permanent, a closed class name as detail) on a `ccxt.AuthenticationError`
(`PermissionDenied` and `AccountSuspended` are subclasses). The class is in `FILLS_STOP_CLASSES` only, so
the rebuild's pinned `STOP_CLASSES` is unchanged. The chain adds `api_key_id` to the `fills_apply` rows it
already reads, drops from the canonical choice any key with a `job_key_refused` row in the 14-day window,
and falls back to the next working key, then to the syncing key. Cooldown semantics, decided on purpose:
`job_key_refused` is in `_UNANSWERED_STOP_CLASSES`, so a refused key's row never starts the account-wide
cooldown the healthy siblings would sit out (the key is handled per key, by the choice). The key stays
passed over until its row leaves the window, even after a secret rotation (runbook section 2 says so).
`_counts_toward_cooldown` now reads its class through the new `_named_stop_class`, with unchanged results.
**Arms:** chain `test_WR_R2_01_the_canonical_key_skips_a_key_whose_job_okx_refused` (2 params: the
refused lower-id key syncing, and its sibling syncing; both must enqueue on the sibling),
`test_WR_R2_01_with_every_key_refused_the_syncing_key_carries_the_job`, cooldown param
`a_refused_job_key_does_not_start_the_cooldown`, the class binding in
`test_cooldown_unanswered_classes_bind_the_job_sets`; job `test_WR_R2_01_a_key_okx_refuses_stops_by_name_before_any_archive_call`
(2 params) and the pin in `test_fills_stop_classes_closed`.
**RED:** `8 failed, 14 passed, 156 deselected` (the refused-key arms answer `cooldown` pre-fix; the job arms
see an unnamed failure).
**GREEN:** `22 passed, 156 deselected`.
**Follow-up, commit ffc16ad9b.** Checking the installed ccxt (4.5.85) against OKX's codes showed that it
maps 50111, 50113 and the permission and IP refusals to authentication classes but leaves 50119 ("API key
doesn't exist", the reviewer's own deleted-key example) a plain `ExchangeError`, so the first commit
missed the headline case. The account check now also stops `job_key_refused` when the error text carries
`"code":"50119"`; any other `ExchangeError` still propagates (arm
`test_WR_R2_01_any_other_venue_error_at_the_account_check_is_not_a_refused_key`). Arm
`test_WR_R2_01_a_key_okx_refuses_stops_by_name_before_any_archive_call` gained the `key_does_not_exist`
param.
**RED (follow-up):** `1 failed, 3 passed, 91 deselected` (the 50119 param; the other refusals already
passed on the first commit).
**GREEN (follow-up):** `4 passed, 91 deselected`.
**Human check:** the refusal classes were exercised with fakes shaped like ccxt's errors, not against OKX.
Only 50119 is matched by code; if OKX answers a deleted key with another unmapped code, it propagates as
before (an unnamed failure) and the stall returns for that key.

### WR-R2-02 (= SFH-R2-F2): the walk's `invalid_input` stops said nothing about which reason applied

**Files modified:** `analytics-service/services/okx_archive_fills.py`,
`analytics-service/tests/test_okx_archive_fills_chain.py`,
`analytics-service/tests/test_okx_archive_fills_job.py`, `docs/runbooks/okxarchivefills-backfill.md`
**Commit:** 2f9ca5071
**Applied fix:** a new `_walk_stop(reason, job)` raises `invalid_input` with the reason literal as the
stop's detail, so `last_error` reads `okx_archive_rebuild: invalid_input walk_cursor_stale` (likewise
`walk_cursor_unreadable`, `walk_pin_unreadable`; the cooldown reads the first token, so it is unchanged),
and its log line reads `invalid_input reason=<reason> job=<id>`. The shared `_invalid` is untouched.
The result block's `info` was NOT changed: `stop.info` is the existing pattern for evidence a stop
carries (`archive_incomplete`), not for a reason, and the reason now rides `last_error`, the surface the
admin page lists. Runbook section 14 names the reason as the word after the class and calls
`walk_cursor_stale` usually harmless and self-clearing (a strategy archived or a key disconnected
mid-walk).
**Arms:** `test_W10_a_stale_cursor_stops_by_name_and_never_ends_the_walk` (asserts the detail and the job
id in the log), `test_SFH_M3_an_unreadable_cursor_stops_by_name_and_never_reads_fresh` and
`test_WR02_a_reclaim_takes_its_plan_from_its_own_stored_block` (assert the detail), plus the control
cooldown param `invalid_input_with_a_reason_rechains`.
**RED:** `3 failed, 178 passed` across the chain, job and walk files (the three job arms).
**GREEN:** `181 passed`.

### SFH-R2-F1: `_walk_step_due` swallowed an unreadable cursor without a log

**Files modified:** `analytics-service/services/okx_archive_fills_chain.py`,
`analytics-service/tests/test_okx_archive_fills_chain.py`, `docs/runbooks/okxarchivefills-backfill.md`
**Commit:** 8bcce49fc
**Applied fix:** `_walk_step_due` takes the strategy id and logs a WARNING `strategy <id> holds
(walk_cursor_unreadable)` when it catches `WalkCursorUnreadable`: a closed token, no row content. The
return value is unchanged (still not due, the chain holds). Runbook section 14 names the line.
**Arms:** `test_SFH_R2_F1_a_hold_on_an_unreadable_cursor_is_logged_by_reason` (asserts the strategy id and
token are logged and a marker planted in the stored row is not).
**RED:** `1 failed, 86 passed` (the chain file).
**GREEN:** `87 passed`.

### Gates (isolated worktree, not the main checkout)

- The six named test files plus `test_okx_archive_fills_map.py`, `_fills_parse.py`, `_apply.py`,
  `_download.py`, `_derive_survival.py`, `_parse.py`, `_rebuild.py`, `_reconcile.py`:
  `1042 passed, 2 warnings`.
- CI strict mypy (`--strict --follow-imports=silent`, the CI file list): `Success: no issues found in 151 source files`.

---

_Fixed: 2026-12-10_
_Fixer: Claude (gsd-code-fixer)_
_Iteration: 2_
