---
phase: 263-okxreachedges-the-phase-262-routed-edges
verdict: SECURED
threats_open: 0
threats_total: 32
threats_closed: 32
asvs_level: 2
block_on: high
verified_at_sha: 9872a2930
---

# Phase 263 OKXREACHEDGES: Security Verification

Verdict: **SECURED**. `threats_open: 0`.

Method: each `<threat_model>` mitigation was looked for in the implemented code (the diff against the merge base, minus `.planning`) or in the recorded PROD procedure (the untracked SC-1 kit, read with ids redacted, and the 263-01 and 263-06 SUMMARYs). Documentation was not taken as evidence. `asvs_level` and `block_on` were not supplied and `.planning/config.json` carries neither, so ASVS L2 and `block_on: high` (the default) were assumed. Every threat is closed, so the choice changes nothing.

## Threat register (T-263-NN, 6 plans, 32 entries including six T-263-SC)

### 263-01 and 263-06 (SC-1 PROD write, recorded procedure)

| ID | Sev | Disp | Status | Evidence |
|---|---|---|---|---|
| T-263-01 wrong database | critical | mitigate | CLOSED | Kit `restore.sql`: first statement in the DO block compares `shobj_description(...)` with `IS DISTINCT FROM` the PRODUCTION marker and RAISEs. `recompute_*.sql` carries the same guard. The lane proof (30 PASS, V1 and V2 refused then RED when neutered) is in 263-01-SUMMARY. |
| T-263-02 unscoped or drifted UPDATE | high | mitigate | CLOSED | Kit: literal id arrays; identity guards (4 keys on one venue account, owner = book, 3 strategies, allocator_id), count guard (100 rows, 28 zero), source guard (54 bit-equal), exact `float8send` before-match, `ROW_COUNT <> 72` RAISE, post-update bit check, zero rows still 28. All inside one `DO` block (one transaction). |
| T-263-03 rows and USD segment inconsistent | high | mitigate | CLOSED | Same DO block updates both: segment update `ROW_COUNT <> 4` RAISE, 72 points bit-equal to csv, array length and date order unchanged, "nothing but the USD returns array changed" check. Payload-shape guards (one `key_inputs` per key, no `returns_stamp` or `writer_basis`, segment 0 USD, 72 points on 18 dates). |
| T-263-04 race with derive or compose | high | mitigate | CLOSED | Kit: clock guard (refuses 00:00-01:45 UTC) and in-flight guard over keys, books and strategies, both inside the DO block. 263-06-SUMMARY records the run at 13:46 UTC with 0 jobs in flight immediately before. |
| T-263-05 nightly flattens rows again | medium | mitigate | CLOSED | Durability read after the 2026-12-02 chain recorded in 263-06-SUMMARY and 263-VERIFICATION: 72/72 rows bit-equal, 28/28 zeros, 72/72 segment points bit-equal. Rollback file existed. |
| T-263-06 ids or amounts in tracked text | medium | mitigate | CLOSED | See "Disclosure checks" below. Kit is outside the checkout (`~/.cache/...`, dir mode 700, files mode 600). |
| T-263-07 service_role claim | medium | mitigate | CLOSED | See "service_role claim" below. |
| T-263-08 no audit trail | low | mitigate | CLOSED | Kit UPDATE sets `updated_at = now()`; byte-exact before capture and rollback files are in the kit; counts, readbacks and the coordinator's answer are in 263-01 and 263-06 SUMMARYs. |
| T-263-23 altered kit or stale state | high | mitigate | CLOSED | `shasum -a 256 -c sha256.txt` re-run by this audit: `restore.sql: OK`, `rollback.sql: OK`. 263-06-SUMMARY records the same check before the run plus the marker, in-flight and clock re-check immediately before it. |

### 263-02 (OKX composite)

| ID | Sev | Disp | Status | Evidence |
|---|---|---|---|---|
| T-263-09 composite deletes pre-reach history | high | mitigate | CLOSED | `job_worker.py` `run_stitch_composite_job`: `_okx_floor` set when `"okx" in venues`; the `lt` delete is skipped or bounded by `.gte("date", floor)`, the `gt` delete is bounded by `.gte("date", floor)`, and `_gap_days` is filtered to `>= _okx_floor`. Arms B, C, E exist and were driven RED by the verifier (floor to `None`: 3 failed). |
| T-263-10 funding-only days published | high | mitigate | CLOSED | `realized_reach_start=_okx_bills_reach_day(_now_utc) if venue == "okx" else None` on the member's `combine_realized_and_funding`; `TestOkxMemberIsBoundedByTheReach`. |
| T-263-11 preserve rule leaks to non-OKX | medium | mitigate | CLOSED | Floor is `None` without an OKX member; `TestNonOkxCompositeKeepsTheWholesaleReconcile`. |
| T-263-12 merge collision with 261 | medium | mitigate | CLOSED | Hunks named by symbol, outside 261's; `git merge-tree` of the branch against current `origin/main` merges all code files cleanly (only `.planning/ROADMAP.md` and `.planning/STATE.md` conflict, see notes). |

### 263-03 (sparse first mark)

| ID | Sev | Disp | Status | Evidence |
|---|---|---|---|---|
| T-263-13 flat history invented | high | mitigate | CLOSED | `broker_dailies.okx_zero_lead` gate 3 (a raw funding row dated before `reach_day`), plus the archive-floor start (WR-01 fix). |
| T-263-14 first mark's row deleted | high | mitigate | CLOSED | Dense zero lead from `max(reach, archive floor)` to `S-1`; `TestSparseFirstMarkKeepsItsRow`; verifier neuter (call gated off) 4 failed. |
| T-263-15 lead overlaps real days | medium | mitigate | CLOSED | Gate 2 (`any(ts.date() < first_mark for ts in returns.index)` returns unchanged). |
| T-263-16 wrong clock | medium | mitigate | CLOSED | Call site uses `_lead_now = _utc_now()` with `_okx_bills_reach_day(_lead_now)`, the span block's seam. |
| T-263-27 csv and USD segment disagree on switched path | high | mitigate | CLOSED | The lead is applied at the marks-apply seam, before the segment is built from the final headline; switched-path probe arms (`[False]`, `[True]`) exist and went RED under neuter. |

### 263-04, 263-05, 263-07 (early nav marks)

| ID | Sev | Disp | Status | Evidence |
|---|---|---|---|---|
| T-263-17 untrustworthy Deribit read written early | high | mitigate | CLOSED | The writer `_write_nav_mark_for_this_derive` and `build_mark_read` are not in the diff (unchanged), so a balance error or unreadable open profit still refuses. Early call sits after `account_state` assignment. |
| T-263-18 and T-263-24 early call reads an input reassigned later | high | mitigate | CLOSED | Census at HEAD: no reassignment of `equity`, `balance_error`, `open_unrealized_usd`, `upnl_unreadable` or `_mark_read_at` between the Deribit early call and the tail. MT5: the early block assigns the four variables, and the later assignments are the same expressions (`open_unrealized_usd = _mt5_equity - _mt5_balance`, `equity = _mt5_equity`), so the value is unchanged. Clean-derive arms assert the literal nav. |
| T-263-19 MT5 mark on mismatched server clock | high | mitigate | CLOSED | Early MT5 call sits after both clock refusals (the `unmapped`/`mismatch` returns at the clock assessment block precede it). `test_a_clock_mismatch_still_writes_nothing`; verifier removed the `return`: RED. |
| T-263-20, T-263-25, T-263-31 mark or refusal twice | medium | mitigate | CLOSED | Tail guard `if not _nav_mark_written_early:` before the tail write; flag set at all three early sites; `TestOneWritePerDeriveOn{Deribit,Mt5,Sfox}`; verifier neuter `if True`: 17 arms RED. |
| T-263-21 same-day retry records refusal for a marked day | medium | mitigate | CLOSED | Check widened to `venue in ("okx", "deribit", "mt5", "sfox")`; verifier neuter reddened 3 arms. |
| T-263-22, T-263-26, T-263-32 merge collision with 261 | medium | mitigate | CLOSED | Same merge-tree result as T-263-12; hunks are in the named branches and the writer region only. |
| T-263-28 sFOX mark from no observed NAV | high | mitigate | CLOSED | Early call is under `if len(_usd_value):` and after the NAV-parse `try:`; `TestNoSfoxMarkWithoutAnObservedNav`; garbage-NAV fixture (`"nan"` row) present. |
| T-263-29 split changes a refusal's disposition | high | mitigate | CLOSED | Handlers moved verbatim into `_sfox_crawl_timed_out`, `_sfox_crawl_truncated`, `_sfox_value_unvaluable`; same `error_kind` (transient, permanent, permanent) and stamps in the diff; `test_job_worker_flipretry.py` change is a stand-in field only. |
| T-263-30 DB error reported as crawl timeout | medium | mitigate | CLOSED | The sFOX early write sits between the two crawl `try:` blocks, outside every crawl `try:`; Deribit and MT5 writes are outside any `try:`; `TestAnSfoxEarlyWriteErrorBubbles`. |

### Supply chain

| ID | Sev | Disp | Status | Evidence |
|---|---|---|---|---|
| T-263-SC (x6, plans 01-07) | low | accept | CLOSED | The diff touches no `package.json`, lockfile, `requirements*` or `pyproject.toml`; no package was installed. |

## Disclosure checks (requested)

- **PROD ids, emails, home paths in tracked files:** none. UUID regex over the added lines of the code diff, over the whole phase directory, and over the ROADMAP, STATE and phase-264 diffs: 0 hits. Email, a home-path pattern, `/home/`, `.cache`, `Keychain`, `DB_PASSWORD`, `postgres://`, JWT-prefix scan over the phase directory and the code diff: 0 hits. The `check:planning-hygiene` SEC-02 local-identity scan reports nothing.
- **Amounts:** no currency amounts. Currency-pattern scan found only prose. The SUMMARYs carry aggregate return percentages (for example the window and cumulative returns per book ordinal) and counts, no balances, NAVs or equity figures. Books are named by ordinal only.
- **Logs:** the diff adds no `logger.*`, `print` or Sentry capture call. The refusal paths reached by the early writes keep their existing log lines and `api_key_id`/`job` convention; no amount is added.

## service_role claim (requested)

`recompute_*.sql`: each book gets one `DO` block that (1) runs the PRODUCTION marker guard, (2) `set_config('request.jwt.claims', '{"role":"service_role"}', true)`, the third argument `true` making it transaction-local, (3) asserts `auth.role() = 'service_role'`, (4) calls only `enqueue_compute_job(p_strategy_id => NULL, p_kind => 'derive_allocator_equity', p_allocator_id => ...)`. There is no session-level `set_config(..., false)` or `SET ROLE` in the kit; the claim ends with the block's transaction. Four blocks, one per book, run at 13:47Z, each reaching `done`.

## Unregistered flags

None. 263-02, 263-03 and 263-07 `## Threat Flags` say "None"; 263-04, 263-05 and 263-06 carry no flag section. REVIEW findings WR-02 to WR-04 are correctness items, not new attack surface.

## Informational notes (not threats, not counted)

1. The SC-1 kit with PROD ids and amounts still sits at `~/.cache/quantalyze/263-sc1` (outside the checkout, mode 700/600). 263-06-SUMMARY says it is no longer needed. Delete it to remove the last copy of PROD ids from the machine.
2. `npm run check:planning-hygiene` currently reports one violation: rule 6c, Phase 263 VERIFICATION is `passed` but its ROADMAP bullet is not ticked. It is a bookkeeping rule, not the local-identity scan, and is cleared by `phase complete 263` at ship.
3. The branch conflicts with current `origin/main` in `.planning/ROADMAP.md` and `.planning/STATE.md` only (10 commits behind). Code and `TODOS.md` merge cleanly. Per the ship-planning guard, the ship branch must carry no `.planning` change, so this resolves itself at ship.
4. Residual composite limits (idle-day hole, sparse first mark, headline versus preserved rows) are booked as TODOS 0.017 and 0.018 with trigger "the first OKX composite member"; PROD has none.

## Threats Open

threats_open: 0
