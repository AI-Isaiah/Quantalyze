---
phase: 261-unitswitchedges-the-phase-256-unit-switch-survivors-re-point
plan: 04
subsystem: analytics-service
tags: [unit-switch, r3-02, account-binding, hmac, derive]
requires:
  - phase: 256-okxunitswitch
    provides: "the stored unit_segments record, _key_binding and the derive's stored-record read"
provides:
  - "_account_binding(venue_account_id, scope): keyed HMAC-SHA256 digest of the exchange account, or None"
  - "_binding_matches: constant-time compare that never raises"
  - "a present-only account_binding in the stored unit_segments record, beside key_binding"
  - "the OR-match read with the named unit_segments_unbound warning"
  - "harness parameters key_id and venue_account_id (defaults byte-identical)"
affects: [261-06, 261-07]
status: complete
actuals:
  tokens: 30000
  tasks: 3
  commits: 3
plan_head_before: 5b6836876e07bf65910d65411e6ea0261505f42b
plan_head_after: 4514abdbf01d62781ab08d38634acb5310677c39
key-files:
  created:
    - analytics-service/tests/test_okx_unit_switch_edges.py
  modified:
    - analytics-service/services/job_worker.py
    - analytics-service/tests/fixtures/okx_unit_switch_derive_harness.py
decisions:
  - "The account binding is HMAC-SHA256 under INTERNAL_API_TOKEN read at call time, message unit_segments.account_binding.v1:<scope>:<uid>; None (key binding only) when the secret or the stamped uid is unusable. Present-only in the record."
  - "A record is accepted when EITHER binding matches; both compared with hmac.compare_digest over UTF-8 bytes. A non-string stored value never matches and never raises."
  - "The unbound warning carries the closed token and the mode; strategy mode adds the strategy id, key mode carries no label because its label is the api key id."
---

# Phase 261 Plan 04: R3-02 the stored unit-switch record binds to the exchange account

A strategy re-pointed to a replacement key on the same OKX account keeps its stored switch: inside the bills window it no longer refuses `ambiguous_boundary`, and beyond it the switch is no longer silently dropped. A different account still derives from scratch (R2-05 stands).

## What was built

- `services/job_worker.py`: `import hmac`; `_UNIT_SEGMENTS_ACCOUNT_BINDING_PREFIX` and `_UNIT_SEGMENTS_UNBOUND`; `_account_binding` and `_binding_matches` right after `_key_binding`; `_unit_segments_payload` takes keyword-only `venue_account_id` and adds `account_binding` after `key_binding` only when it is not None (the dict is built then returned, key order version, key_binding, account_binding, segments, unpriced_days, withheld_days); both call sites pass `ctx.key_row.get("venue_account_id")`; `_read_stored_unit_segments` accepts on the key binding OR the account binding and otherwise logs one named WARNING and returns None. Nothing else in the file moved (no `_resolve_unit_switch`, `_book_switched_series`, `_switched_key_usd`, CR-02 prior arm, `_reconstruct_ccxt_member`, `_reconcile_full_delete`, `_span_named` block or mark writer).
- Harness (additive): `_build_ctx` and `run_switched_derive` take `key_id="key-sw"` and `venue_account_id=None`; the key row carries `venue_account_id` only when given; in key mode the job's `api_key_id` is `key_id`. With the defaults the five-file baseline is the same 178 passed before and after.
- `tests/test_okx_unit_switch_edges.py` (new): ten tests under `-k repoint` in three classes (the re-point arms, the locked fallbacks, the leak and warning pins).

## Commits

- `28903bf3f` feat(261-04): a key re-pointed on the same OKX account keeps its stored unit switch (harness, `_account_binding`, read, write, the tracer arm)
- `97e25e96b` test(261-04): a same-account re-point keeps its switch beyond the window, and the locked fallbacks hold
- `4514abdbf` test(261-04): the account binding is keyed, never the uid, and the unbound warning names no id

## PROOF-01

RED before the change (the tracer arm on the code before this plan, `red-head-task1.txt`, the lines carrying the assertion):

```
E   AssertionError: DispatchResult(outcome=<DispatchOutcome.FAILED: 'failed'>, error_message='derive_broker_dailies: realized read incomplete (daily_pnl_non_usd_okx; unit switch: ambiguous_boundary)', error_kind='permanent', trade_count=None)
/.../analytics-service/tests/test_okx_unit_switch_edges.py:79: AssertionError: DispatchResult(outcome=<DispatchOutcome.FAILED: 'failed'>, error_message='derive_broker_dailies: realized read incomplete (daily_pnl_non_usd_okx; unit switch: ambiguous_boundary)', error_kind='permanent',
FAILED tests/test_okx_unit_switch_edges.py::TestARepointedKeyOnTheSameAccountKeepsItsSwitch::test_repoint_inside_the_bills_window_keeps_the_switch
1 failed in 17.56s
```

N1 (the read loses its account-binding arm; byte backup `job_worker.py.n1`):

```
tests/test_okx_unit_switch_edges.py:114: in test_repoint_inside_the_bills_window_keeps_the_switch
E   AssertionError: DispatchResult(outcome=<DispatchOutcome.FAILED: 'failed'>, error_message='derive_broker_dailies: realized read incomplete (daily_pnl_non_usd_okx; unit switch: ambiguous_boundary)', error_kind='permanent', trade_count=None)
tests/test_okx_unit_switch_edges.py:148: in test_repoint_beyond_the_bills_window_keeps_the_switch
E   AssertionError: the stored switch was silently lost
FAILED ...::test_repoint_inside_the_bills_window_keeps_the_switch
FAILED ...::test_repoint_beyond_the_bills_window_keeps_the_switch
2 failed, 4 deselected, 3 warnings in 11.35s
N1 restore cmp silent
6 passed in 11.67s        (-k repoint, after the restore)
```

N3 (the read accepts any record carrying a non-empty `account_binding`, without comparing; byte backup `job_worker.py.n3`):

```
tests/test_okx_unit_switch_edges.py:181: in test_repoint_to_another_account_derives_from_scratch
E   AssertionError: DispatchResult(outcome=<DispatchOutcome.FAILED: 'failed'>, error_message='derive_broker_dailies: realized read incomplete (daily_pnl_non_usd_okx; unit switch: switch_back)', error_kind='permanent', trade_count=None)
tests/test_okx_unit_switch_edges.py:200: in test_repoint_with_an_unstamped_key_matches_the_key_binding_only
tests/test_okx_unit_switch_edges.py:74: in _assert_refused_ambiguous
E   AssertionError: DispatchResult(outcome=<DispatchOutcome.DONE: 'done'>, error_message=None, error_kind=None, trade_count=None)
FAILED ...::test_repoint_to_another_account_derives_from_scratch
FAILED ...::test_repoint_with_an_unstamped_key_matches_the_key_binding_only
2 failed, 4 deselected in 12.60s
N3 restore cmp silent
6 passed in 12.70s        (-k repoint, after the restore)
```

N2 (the write never adds `account_binding`; byte backup `job_worker.py.n2`; the digest in the key-mode line is elided, it is a synthetic uid under a synthetic secret):

```
tests/test_okx_unit_switch_edges.py:119: in test_repoint_inside_the_bills_window_keeps_the_switch
E   AssertionError: DispatchResult(outcome=<DispatchOutcome.FAILED: 'failed'>, error_message='derive_broker_dailies: realized read incomplete (daily_pnl_non_usd_okx; unit switch: ambiguous_boundary)', ...
tests/test_okx_unit_switch_edges.py:153: in test_repoint_beyond_the_bills_window_keeps_the_switch
E   AssertionError: the stored switch was silently lost
tests/test_okx_unit_switch_edges.py:250: in test_repoint_key_mode_writes_both_bindings
E   AssertionError: assert None == '<64-hex synthetic digest>'
tests/test_okx_unit_switch_edges.py:282: in test_repoint_record_never_carries_the_uid_or_an_unkeyed_digest_of_it
E   AssertionError: the record carries no account binding
tests/test_okx_unit_switch_edges.py:282: in test_repoint_record_never_carries_the_uid_or_an_unkeyed_digest_of_it
E   AssertionError: the record carries no account binding
5 failed, 5 deselected, 3 warnings in 14.85s
N2 restore cmp silent
10 passed in 13.24s       (-k repoint, after the restore)
```

After the last restore `git status` showed only the intended test edit and `job_worker.py` equal to its committed content.

## Verification

- `-k repoint`: 10 passed. Founder pin `tests/test_unit_switch_founder_pin.py`: 3 passed, untouched.
- Five-file baseline (`test_unit_switch`, derive, key_mode, readers, fetch): 178 passed before the harness change, 178 passed after.
- Census (every `tests/test_*.py` naming `okx_unit_switch_derive_harness`, `_unit_segments_payload` or `_key_binding`): `test_okx_unit_switch_edges`, `test_okx_reach_guard`, `test_okx_unit_switch_derive`, `test_okx_unit_switch_key_mode`, `test_okx_unit_switch_readers`, `test_unit_switch_founder_pin`: 93 passed. Census plus `test_unit_switch.py` and `test_okx_unit_switch_fetch.py`: 207 passed.
- CI mypy strict command: `Success: no issues found in 150 source files`.
- Acceptance greps: `import hmac` 1; `def _account_binding` 1; `hmac.compare_digest` 1 occurrence (inside `_binding_matches`); the non-constant-time `stored.get("key_binding") != _key_binding` compare 0; `os.getenv("INTERNAL_API_TOKEN")` once, inside `_account_binding`; harness `venue_account_id: str | None = None` twice.

## Deviations from Plan

**1. [Rule 1 - test arm quality] The beyond-window arm was first RED by `KeyError`, not by assertion.**
- Found during: Task 2 N1.
- Issue: with the account arm removed, the silent loss left no `unit_switch` flag, so the subscript raised `KeyError`. The plan requires RED by assertion.
- Fix: the arm now asserts `unit_segments is not None` ("the stored switch was silently lost") first and reads the flag with `.get`. The same tightening was made in Task 3 for the key-mode and uid-leak arms (`record.get("account_binding")` with an explicit assertion), so N2 is five `AssertionError`s. N1 and N2 were re-run after each edit; the captures above are the final ones.
- Files: `analytics-service/tests/test_okx_unit_switch_edges.py`. Commits: `97e25e96b`, `4514abdbf`.

**2. [Measurement note] Two acceptance commands are phase-level and cannot read as written.** `git diff --name-only <merge-base> -- analytics-service/services` lists three files (`job_worker.py`, `analytics_runner.py`, `nav_twr.py`) and `git diff --quiet <merge-base> -- supabase src` exits 1, because plans 01 to 03 of this phase (already on the branch) changed `analytics_runner.py`, `nav_twr.py` and the factsheet TS files. Measured against this plan's own base instead, `git diff --name-only 5b6836876 HEAD` lists exactly `job_worker.py`, the harness and the new test file: no `supabase/` and no `src/` change from this plan.

Otherwise: plan executed as written. No auth gates.

## Known limits (recorded, not fixed; CONTEXT)

- A secret rotation together with a re-point before the next derive un-binds the record (the key binding still matches without a re-point, so one derive re-binds it).
- Marks are read per key, so the replacement key has no marks before its own first day (Deferred in CONTEXT).
- A replacement key not yet stamped with `venue_account_id` falls back to the key binding only (pinned by `test_repoint_with_an_unstamped_key_matches_the_key_binding_only`).
- Key mode: the account binding is written but cannot change behaviour, because the key-mode record is read by key id (`key_inputs:<key>`); a re-pointed key in key mode has no record and derives from scratch (pinned by `test_repoint_key_mode_writes_both_bindings`).
- Reversibility is costly: changing the prefix, the scope rule or the secret un-binds every stored record; one derive re-binds each through the key binding.

## Known Stubs

None.

## Threat Flags

None beyond the plan's register: the new column content is a keyed digest (T-261-08, T-261-09 pinned by the leak and per-scope arms), T-261-10 by N3, T-261-11 by `hmac.compare_digest`, T-261-12 by the caplog arm.

## Self-Check: PASSED

- `analytics-service/tests/test_okx_unit_switch_edges.py`, `analytics-service/services/job_worker.py` and the harness exist; commits `28903bf3f`, `97e25e96b` and `4514abdbf` are ancestors of HEAD; `git rev-list --count 5b6836876..HEAD` was 3 before this summary commit.
