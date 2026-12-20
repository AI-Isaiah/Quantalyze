---
phase: 289-bookaum-the-book-shows-one-aum-figure-made-of-each-key-s-cap
fixed_at: 2026-12-20T00:00:00Z
review_path: .planning/phases/289-bookaum-the-book-shows-one-aum-figure-made-of-each-key-s-cap/289-REVIEW.md
iteration: 1
findings_in_scope: 5
fixed: 5
skipped: 0
status: all_fixed
---

# Phase 289: Code Review Fix Report (backend PR)

**Fixed at:** 2026-12-20
**Source review:** 289-REVIEW.md (WR-01, WR-02; silent-failure-hunter SF-01, SF-02, SF-03; LOW and Info ignored)
**Iteration:** 1
**Verification ran in:** the main checkout of the 289 worktree (`quantalyze-289`, branch `phase-289-bookaum`), no isolated fixer worktree, by the caller's instruction. Nothing under `src/` and no other worktree was touched.

**Summary:**
- Findings in scope: 5
- Fixed: 5 (four commits; SF-02 and SF-03 share one commit because they edit the same epilogue call)
- Skipped: 0

No payload byte of any existing field moves. WR-02 and SF-02 change only the additive `aum_basis` / `aum_reading_day` pair (a terminal's `basis` / `reading_day`), and SF-03 adds a log line. No curve value, anchor or existing list changes. `failing_key_exits` and `no_capital_exited_keys` are byte-unchanged (the freeze).

## Fixed Issues

### WR-01: exit lists can name a key that also holds a terminal

**Files modified:** `analytics-service/services/allocator_equity_compose.py`, `analytics-service/tests/test_allocator_equity_terminals.py`
**Commit:** 2318db524
**Applied fix:** The compose docstring now claims "named in exactly one list" only of `key_omissions` ("never repeats a named key and never names a terminal holder") and says in a second paragraph that `failing_key_exits` and `no_capital_exited_keys` CAN name a terminal holder, and that a reader treats `key_terminals` membership as "in AUM". No code change. New test `test_an_exit_list_can_name_a_key_that_also_holds_a_terminal` (two arms: `failing_key_exit_at_the_last_day` with a `read_incomplete` key reaching L, and `no_capital_exit_at_the_last_day` with a `nonpositive` exit on L) asserts the key is in BOTH `key_terminals` and the exit list, that the sum still equals the curve, and that `key_omissions` is absent.
The orchestrator still owns the 289-08-PLAN (S3) and 289-13-PLAN (q4-dash) amendments: S3 must skip any key that holds a terminal.

**PROOF-01.** Neuter: after the lists are built, filter both exit lists by terminal holders (the "make them disjoint" alternative), on a byte backup of `allocator_equity_compose.py`.
```
FAILED tests/test_allocator_equity_terminals.py::test_an_exit_list_can_name_a_key_that_also_holds_a_terminal[failing_key_exit_at_the_last_day]
FAILED tests/test_allocator_equity_terminals.py::test_an_exit_list_can_name_a_key_that_also_holds_a_terminal[no_capital_exit_at_the_last_day]
2 failed, 38 deselected in 13.66s
RESTORED   (cp from backup, cmp clean)
2 passed, 38 deselected in 12.27s
```

### WR-02: a departed key's terminal read basis null although its row carries the pair

**Files modified:** `analytics-service/services/job_worker.py`, `analytics-service/tests/test_allocator_equity_departed.py`
**Commit:** 941b396c1
**Applied fix:** In the compose job's departed branch, beside `read_realized_terminal(departed_payload)`, the same never-raising `read_aum_basis` read the counted branch makes: a valid pair goes into `aum_basis_by_key`, a half-present or malformed pair is counted into `aum_basis_malformed` (the existing counts-only warning). New job-level test `test_a_departed_key_ending_on_the_last_day_carries_its_stored_aum_basis`: a key disconnected on the curve's last day, with a stored `wallet_only` pair, gets a terminal whose `basis` is `wallet_only` and `reading_day` its stored day; the live key's row has no pair, so its terminal stays null (the assertion cannot be met by a pair read for the wrong key).

**PROOF-01.** Neuter: the departed read replaced by `_departed_aum = None`, on a byte backup of `job_worker.py`.
```
E       AssertionError: assert None == 'wallet_only'
FAILED tests/test_allocator_equity_departed.py::test_a_departed_key_ending_on_the_last_day_carries_its_stored_aum_basis
1 failed, 134 deselected in 10.01s
RESTORED   (cp from backup, cmp clean)
1 passed, 134 deselected in 9.90s
```

### SF-01: keys left out of AUM that no list names (premise: never surfaces on a ready book)

**Files modified:** `analytics-service/tests/test_allocator_equity_terminals.py`, `analytics-service/tests/test_derive_allocator_equity_job.py` (comment only)
**Commit:** 3f165ebe1
**Applied fix:** No payload byte changes (the four fall-back pins keep byte-equality). New test `test_a_key_named_by_no_list_always_blocks_the_book` over the two shapes the finding lists: `no_capital_candidate_fallback` (a candidate whose replay refuses) and `anchored_without_returns` (a funded key with no return series). Each asserts `dropped_key` in `degrade_reasons`, `is_trustworthy is False`, the key holds no terminal, `key_omissions` is absent, and the sum still equals the curve. The third unnamed case (a legacy null-anchor row with no token) was already pinned by `test_key_omissions_skips_an_unknown_reason`. The `_nc_without_run_stamps` comment now says its `key_omissions` pop means the equality does NOT cover that field, and points at the new test as what holds the gap off a ready book.

**PROOF-01.** Three neuters, each on a byte backup, each restored with `cp` and `cmp`.
```
neuter A: DROPPED_KEY removed from _BLOCKING_REASONS (allocator_equity_derive.py)
E       assert True is False
FAILED ...::test_a_key_named_by_no_list_always_blocks_the_book[no_capital_candidate_fallback]
FAILED ...::test_a_key_named_by_no_list_always_blocks_the_book[anchored_without_returns]
2 failed, 40 deselected in 10.47s            RESTORED-A

neuter B: the anchored_without_returns branch no longer adds DROPPED_KEY (compose)
E       AssertionError: assert 'dropped_key' in ['d3_missing_series']
FAILED ...::test_a_key_named_by_no_list_always_blocks_the_book[anchored_without_returns]
1 failed, 1 passed, 40 deselected in 9.84s   RESTORED-B

neuter C: the no-capital fallback no longer adds DROPPED_KEY (compose)
E       AssertionError: assert 'dropped_key' in ['no_anchor']
FAILED ...::test_a_key_named_by_no_list_always_blocks_the_book[no_capital_candidate_fallback]
1 failed, 1 passed, 40 deselected in 10.03s  RESTORED-C

GREEN after restore: 2 passed, 40 deselected in 9.78s
```

### SF-02: an OKX key whose mark was refused for options was labelled account equity

**Files modified:** `analytics-service/services/aum_basis.py`, `analytics-service/services/job_worker.py`, `analytics-service/tests/test_aum_basis.py`
**Commit:** 7acffe6e2 (shared with SF-03)
**Applied fix:** `aum_basis_fields` takes `mark_refusal: str | None = None`. On the OKX live arm (`mark_day is None`, venue `okx` after strip and lower-case) a refusal in `{option_value_unverified, option_value_unreadable}` returns `{}`, so no pair is written. An older stored mark (an accepted mark), other refusals and other venues are unchanged. The epilogue passes `_nav_mark_refusal` (the value the row's `nav_mark_refusal` already holds). Tests: `test_okx_live_read_under_an_option_refusal_names_no_basis` (both tokens, the unrefused live arm, a non-option refusal, a stored older mark, Bybit unaffected) and `test_okx_option_refusal_through_the_derive_writes_no_pair_and_says_so[both tokens]` (real OKX key-mode derive, option read patched to the token, the row carries `nav_mark_refusal` and no pair), and `test_okx_unrefused_live_read_keeps_its_pair_and_logs_nothing`.

**PROOF-01.** Neuter 1: the guard's token set emptied (`mark_refusal in set()`). Neuter 2: the epilogue stops passing `mark_refusal`.
```
neuter 1:
FAILED tests/test_aum_basis.py::test_okx_live_read_under_an_option_refusal_names_no_basis
FAILED tests/test_aum_basis.py::test_okx_option_refusal_through_the_derive_writes_no_pair_and_says_so[option_value_unverified]
FAILED tests/test_aum_basis.py::test_okx_option_refusal_through_the_derive_writes_no_pair_and_says_so[option_value_unreadable]
3 failed, 2 passed, 46 deselected in 14.82s      RESTORED-SF02a
neuter 2:
FAILED tests/test_aum_basis.py::test_okx_option_refusal_through_the_derive_writes_no_pair_and_says_so[option_value_unverified]
FAILED tests/test_aum_basis.py::test_okx_option_refusal_through_the_derive_writes_no_pair_and_says_so[option_value_unreadable]
2 failed, 3 passed, 46 deselected in 13.15s      RESTORED-SF02b
GREEN after restore: 5 passed, 46 deselected in 12.14s
```

### SF-03: a known venue with an unknown reading day silently dropped the wallet-only label

**Files modified:** `analytics-service/services/job_worker.py`, `analytics-service/tests/test_aum_basis.py`
**Commit:** 7acffe6e2 (shared with SF-02)
**Applied fix:** In the epilogue, when `aum_basis_fields` returns `{}`, the anchor is non-null and `aum_basis_for` names a row for the venue, one `logger.warning` says the key "wrote no AUM basis pair; its terminal reads as not recorded". The message carries the venue (a closed vocabulary) and nothing else: no key id, day or amount. It also fires on the deliberate SF-02 option refusal (the literal reading of the finding: venue in table, anchor non-null, result empty); the refusal is intentional, so the line is a once-per-derive signal there, not a defect alarm. Tests: the two SF-02 through-the-derive arms assert exactly one such warning with no key id, year or anchor in it, the unrefused arm asserts none, and `test_a_known_venue_with_an_unknown_reading_day_says_so` drives a real Bybit live derive with `aum_reading_day` patched to `None` (the unknown-day case the finding names).

**PROOF-01.** Neuter: the warning's condition made unreachable (`and False`), on a byte backup of `job_worker.py`.
```
FAILED tests/test_aum_basis.py::test_okx_option_refusal_through_the_derive_writes_no_pair_and_says_so[option_value_unverified]
FAILED tests/test_aum_basis.py::test_okx_option_refusal_through_the_derive_writes_no_pair_and_says_so[option_value_unreadable]
FAILED tests/test_aum_basis.py::test_a_known_venue_with_an_unknown_reading_day_says_so
3 failed, 2 passed, 46 deselected in 13.23s      RESTORED-SF03 (cmp clean)
```

## Verification (after all four fix commits, HEAD 7acffe6e2)

From `analytics-service/`:
- The compose census (`grep -lE 'compose_allocator_equity|run_derive_allocator_equity_job|allocator_equity_compose' tests/*.py`, 25 files at this HEAD, up from 22 when the brief was written) plus `tests/test_aum_basis.py tests/test_aum_venue_oracles.py tests/test_allocator_equity_terminals.py tests/test_bybit_first_mark_freeze.py`: `1178 passed, 4 warnings in 28.45s`.
- mypy strict, the CI command: `Success: no issues found in 154 source files`.
- No sha was re-pinned. Phase 300's hunks and Phase 301's Bybit code are untouched.

## Notes for the orchestrator

- WR-01 leaves two UI plan amendments open (289-08 S3 and 289-13 q4-dash must skip any key holding a terminal).
- IN-01 through IN-06 and the rest of the Info list were out of scope and are not touched.

## Round 3

**SF-R2-01 (MEDIUM, orchestrator ruling: fix it). FIXED.** On OKX the epilogue's `aum_basis_fields(...)` call in `analytics-service/services/job_worker.py` now passes `mark_refusal=_okx_option_refusal or _nav_mark_refusal`. `build_mark_read` ranks `balance_error` and `upnl_unreadable` ahead of the caller's option refusal, so an OKX account holding an option AND an unreadable `upl` reached the epilogue as `upnl_unreadable` and kept its `account_equity` name with no SF-03 warning. `_OKX_OPTION_REFUSALS` is NOT widened: an OKX key with no option and a garbled `upl` is still account equity.

**Scope check.** `_okx_option_refusal` is bound to `None` before the venue chain (`job_worker.py`, next to `_nav_mark_refusal`, in the same function as the epilogue) and is assigned only on the OKX branch by `_read_okx_option_refusal_once_per_day`. It is therefore bound on every path that reaches the epilogue and is `None` on every other venue; `aum_basis_fields` also gates the option guard on `venue == okx` and `mark_day is None`, so a stored (older) mark keeps its pair. mypy strict agrees. No narrower expression was needed.

**Tests** (`analytics-service/tests/test_aum_basis.py`):
- `test_okx_option_token_beats_an_unreadable_upl_through_the_derive` (parametrized over both option tokens): real key-mode derive, OKX live arm, option read answers the token AND `upnl_unreadable=True`; asserts the persisted `nav_mark_refusal == "upnl_unreadable"`, a non-null anchor, no pair, exactly one SF-03 warning.
- `test_okx_unreadable_upl_alone_keeps_its_pair_through_the_derive`: the counterpart through the derive, `upnl_unreadable` alone keeps `account_equity` / `2026-03-10` and logs nothing. The existing unit arm (`aum_basis_fields(..., mark_refusal="upnl_unreadable") == live`) is unchanged.
- `_derive_okx_live` gained a keyword-only `upnl_unreadable` argument.

**PROOF-01 record (verbatim).** Neutered copy: `mark_refusal=_okx_option_refusal or _nav_mark_refusal,` reverted to `mark_refusal=_nav_mark_refusal,` (backup `cp`'d first), `pytest tests/test_aum_basis.py`:

```
FAILED tests/test_aum_basis.py::test_okx_option_token_beats_an_unreadable_upl_through_the_derive[option_value_unverified]
FAILED tests/test_aum_basis.py::test_okx_option_token_beats_an_unreadable_upl_through_the_derive[option_value_unreadable]
2 failed, 52 passed in 13.68s
```

Byte-restore: `cp <backup> services/job_worker.py && cmp <backup> services/job_worker.py` printed `RESTORED_BYTE_EQUAL`; `tests/test_aum_basis.py` then `54 passed in 16.37s`.

**Verification (from `analytics-service/`, run in the Phase 289 worktree).**
- `tests/test_aum_basis.py tests/test_aum_venue_oracles.py tests/test_allocator_equity_terminals.py tests/test_nav_marks_compose_roundtrip.py`: `163 passed in 17.74s`.
- mypy strict, the CI command: `Success: no issues found in 154 source files`.
- Phase 300's hunks and Phase 301's Bybit code are untouched.

---

_Fixed: 2026-12-20_
_Fixer: Claude (gsd-code-fixer)_
_Iteration: 1_
