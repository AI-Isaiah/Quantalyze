---
phase: 265-carriedmediums-the-six-mediums-carried-from-v1-22-are-fixed
plan: 07
subsystem: mt5-validation
tags: [mt5, contract-fixture, cross-language-parity, status-contract]
requires: ["265-06"]
provides:
  - "contract fixture case mt5_server_mismatch (site C4, 424, MT5_SERVER_MISMATCH, recoverable) checked by Python and TypeScript"
  - "adapter twin pinning the worker half (non-permanent, message names the mismatch, no server value)"
  - "STATUS_CONTRACT row S-32"
affects:
  - analytics-service/tests/fixtures/validate_key_venue_transient_contract.json
  - analytics-service/docs/STATUS_CONTRACT.md
key-files:
  created: []
  modified:
    - analytics-service/tests/fixtures/validate_key_venue_transient_contract.json
    - analytics-service/tests/test_validate_key_venue_transient.py
    - tests/lib/validate-key-venue-transient-parity.test.ts
    - analytics-service/tests/test_mt5_validate_parity.py
    - analytics-service/tests/test_ingestion_mt5.py
    - src/components/strategy/UpdateMt5SecretDialog.test.tsx
    - src/app/(dashboard)/strategies/new/wizard/steps/MultiKeyConnectStep.test.tsx
    - analytics-service/docs/STATUS_CONTRACT.md
decisions:
  - "Founder ruling 2026-12-06, 'New retryable message (Recommended)', continued from plan 06"
  - "The adapter twin is a PIN of unchanged behaviour; the RED gate for [225-MT5-SERVER-MISMATCH-TRANSIENT-COPY] is plan 06's router test"
  - "The rotate-secret dialog pin asserts no Retry control (the dialog passes no onRetry); Retry is asserted on the connect step"
metrics:
  completed: 2026-12-06
  tasks: 3
status: complete
verified_at_sha: bd6ceaa887663ab531b299fa80142b7ed3af5b31
drift_subjects:
  - analytics-service/tests/fixtures/validate_key_venue_transient_contract.json
  - tests/lib/validate-key-venue-transient-parity.test.ts
  - analytics-service/docs/STATUS_CONTRACT.md
actuals:
  tokens: 40000
  tasks: 3
  commits: 3
plan_head_before: bf66ed60e208903cfe1ad087864f11c0683f09c2
plan_head_after: bd6ceaa887663ab531b299fa80142b7ed3af5b31
---

# Phase 265 Plan 07: The MT5 server-mismatch contract, in both languages Summary

The new `MT5_SERVER_MISMATCH` answer is now a case in the cross-language contract fixture that the Python wire suite and the TypeScript parity test both check, the worker half and the two wizard surfaces are pinned, and `STATUS_CONTRACT.md` carries the new site as S-32.

## Commits

| Task | Commit | What |
|------|--------|------|
| 1 (tracer) | ea8586caf | fixture case `mt5_server_mismatch`, wire test through the real stack (another server and no server), census entry, hoisted-copy pin, TS `EXPECTED` row, `TOTAL_CASES` 19 -> 20, `DISTINCT_WIRE_CODES` 12 -> 13 |
| 2 | f4cff1be7 | router half of the parity test restated to the new code, adapter twin, dialog pin, connect-step pin |
| 3 | bd6ceaa88 | `STATUS_CONTRACT.md` row S-32, dated tally and heading notes (32 rows) |

## Which test is the RED gate

The adapter twin is a pin of unchanged behaviour: it passes at HEAD and after, because the worker half needed no code change (`unknown` retries exactly as `transient`; only `permanent` stops a retry in `mark_compute_job_failed`; `Mt5ServerMismatchError`'s fixed message already says "on another broker server"). The RED gate for `[225-MT5-SERVER-MISMATCH-TRANSIENT-COPY]` is plan 06's router test (`test_mt5_validate.py`), shown RED in `265-06-SUMMARY.md`. This plan's contract case is RED before the fixture case exists (Task 1 step 1), and every pin below was shown able to fail by neutering.

## PROOF-01 evidence (verbatim)

### Contract case: RED before the fixture case existed (Python)

```
FAILED tests/test_validate_key_venue_transient.py::test_c4_mt5_server_mismatch_carries_its_own_machine_code[another_server]
FAILED tests/test_validate_key_venue_transient.py::test_c4_mt5_server_mismatch_carries_its_own_machine_code[no_server]
FAILED tests/test_validate_key_venue_transient.py::test_every_fixture_case_is_named_and_driven_here
3 failed, 55 passed
E       KeyError: 'mt5_server_mismatch'
E       AssertionError: the committed fixture's case set drifted from the census typed in this file. only in fixture: []; only in census: ['mt5_server_mismatch']. ...
```

GREEN after the case: `58 passed`.

### TS parity: failure messages before the row and the counts moved

With the case in the fixture and no `EXPECTED` row: 4 failed, 62 passed:

```
AssertionError: The fixture lost or gained cases. ...: expected 20 to be 19 // Object.is equality
FAIL ... C4 / mt5_server_mismatch - wire code MT5_SERVER_MISMATCH renders the right verdict
FAIL ... C4 / mt5_server_mismatch - the wire `recoverable` matches the independently typed roster
FAIL ... C4 / mt5_server_mismatch - the rendered envelope offers the affordance the roster expects
```

After the row and `TOTAL_CASES = 20`: 1 failed, 65 passed: `AssertionError: expected 13 to be 12 // Object.is equality` (the distinct-code guard). Both counts were moved to the values the guards printed; nothing was loosened. GREEN: `Test Files 1 passed (1)`, `Tests 66 passed (66)`. Both non-recoverable counts are unchanged (4 and 3).

### Contract case neutered (fixture `code` back to `NETWORK_UNAVAILABLE`, detail back to the network detail, from a byte backup)

Python, RED for both session shapes:

```
E       assert {'code': 'NET...erable': True} == {'code': 'MT5...erable': True}
E         {'detail': 'Network error reaching the exchange. Check connectivity and try again.'} != {'detail': 'We signed in, but your broker reported a different server name than the one you entered, or reported none....
E         {'code': 'NETWORK_UNAVAILABLE'} != {'code': 'MT5_SERVER_MISMATCH'}
FAILED tests/test_validate_key_venue_transient.py::test_c4_mt5_server_mismatch_carries_its_own_machine_code[another_server]
FAILED tests/test_validate_key_venue_transient.py::test_c4_mt5_server_mismatch_carries_its_own_machine_code[no_server]
2 failed, 56 passed
```

TypeScript, RED through the distinct-code guard (the neutered body reuses `NETWORK_UNAVAILABLE`, which already has a row, so the per-case verdict test rightly stays green; the guard is what sees the contract lose its code):

```
AssertionError: expected 12 to be 13 // Object.is equality
Tests  1 failed | 65 passed (66)
```

Restore: `cp` from the backup, `cmp` printed nothing, `cmp exit=0`. GREEN: `58 passed` (Python), `Test Files 1 passed (1)`, `Tests 66 passed (66)` (TS). Fixture detail check: `detail equals constant: True` (the new case's `body.detail` equals `MT5_SERVER_MISMATCH_DETAIL` byte for byte).

### Adapter twin neutered (`services/job_worker.py`: a `classify_exception` arm returning `permanent` for `Mt5ServerMismatchError`, from a byte backup)

```
E       AssertionError: ('permanent', 'MT5 account mismatch: the terminal presented the expected login on another broker server')
E       assert 'permanent' != 'permanent'
FAILED tests/test_ingestion_mt5.py::test_the_worker_keeps_retrying_a_session_on_another_server_with_a_named_message[another]
FAILED ...[none]
FAILED ...[empty]
FAILED ...[blank]
4 failed, 43 deselected
```

Restore: `cmp exit=0`. GREEN: `4 passed, 43 deselected`.

### Router/adapter parity pin neutered (`routers/exchange.py`: the server-branch raise answers `NETWORK_UNAVAILABLE` / `NETWORK_ERROR_DETAIL` again, from a byte backup)

```
E       AssertionError: assert 'NETWORK_UNAVAILABLE' == 'MT5_SERVER_MISMATCH'
FAILED tests/test_mt5_validate_parity.py::test_a_session_on_another_server_is_refused_the_same_way_on_both_paths
1 failed, 33 passed
```

Restore: `cmp exit=0`. GREEN: `34 passed`.

### Dialog pin neutered (`src/lib/wizardErrors.ts`: `"KEY_MT5_SERVER_MISMATCH"` removed from the rotate-secret roster, from a byte backup)

```
FAIL  src/components/strategy/UpdateMt5SecretDialog.test.tsx > UpdateMt5SecretDialog > KEY_MT5_SERVER_MISMATCH is recognised, not UNKNOWN, and hides the connect-surface bullets
Tests  1 failed | 16 passed (17)
```

Restore: `cmp exit=0`. GREEN: `Tests 17 passed (17)`.

### Connect-step pin neutered (`src/lib/wizardErrors.ts`: the `MT5_SERVER_MISMATCH` row of `VENUE_WIRE_CODE_TO_VERDICT` removed; `KNOWN_ADD_KEY_CODES` derives from it, so the step admits nothing and renders UNKNOWN; from a byte backup)

```
FAIL  src/app/(dashboard)/strategies/new/wizard/steps/MultiKeyConnectStep.test.tsx > ... > [265] renders KEY_MT5_SERVER_MISMATCH, not UNKNOWN, WITH a Retry, and never calls it a network fault
Tests  1 failed | 91 passed (92)
```

Restore: `cmp exit=0`. GREEN: `Tests 92 passed (92)`.

## Gates (Task 3)

- Whole analytics suite, `python3 -m pytest -q -p no:cacheprovider` from `analytics-service/`: `19 failed, 18427 passed, 104 skipped, 2 xfailed in 620.33s`. The 19 are exactly the known local-env failures: 17 in `tests/test_metrics.py`, 1 in `tests/test_qstats_gate.py`, 1 in `tests/test_xdist_group_is_real.py`. No other failure.
- mypy strict (CI command): `Success: no issues found in 150 source files`.
- The eleven TS files (`wizardErrors`, `seam-venue-vocabulary.invariant`, `wizardKeyRosters`, `dialog-envelope.invariant`, the parity test, the dialog, the connect step, and the four route tests): `Test Files 11 passed (11)`, `Tests 1143 passed (1143)`. The route tests are unchanged and green.
- `npm run typecheck`: exit 0. eslint over the TS files plans 06 and 07 changed (plus the parity test): no output, exit 0.
- `grep -a -c '^| S-' analytics-service/docs/STATUS_CONTRACT.md` prints 32 (HEAD 31; no parallel phase added a row first). `grep -a -c 'MT5_SERVER_MISMATCH' ...` prints 1 (the S-32 row; the notes name the row and code in prose without the literal).
- Acceptance greps: `mt5_server_mismatch` in the fixture 2 (HEAD 0), in `test_validate_key_venue_transient.py` 3 (HEAD 0); `MT5_SERVER_MISMATCH` in the parity test (TS) 3, in `test_mt5_validate_parity.py` 3; `classify_exception` in `test_ingestion_mt5.py` 3 (HEAD 1); `KEY_MT5_SERVER_MISMATCH` in the dialog test 2 and in the connect-step test 3.

## Deviations from Plan

**1. [Rule 3 - plan premise cannot be honoured] The rotate-secret dialog pin does not assert a Retry control**
- **Found during:** Task 2 (dialog test)
- **Issue:** the plan's behaviour block says the dialog "offers Retry". `UpdateMt5SecretDialog` passes `ErrorEnvelope` no `onRetry`, so no code renders a Retry control there. The sibling `KEY_MT5_SERVER_UNKNOWN` test records the same limit and says so.
- **Fix:** the dialog pin asserts what the dialog does render (the code attribute, the title, the retry bullet text, the two hidden connect-surface bullets). Retry is asserted on the connect step, where `onRetry` exists, and the recoverable verdict is gated in `wizardErrors.test.ts` and the TS parity test.
- **Commit:** f4cff1be7

**2. [Rule 2 - additional pin] Hoisted-copy pin extended**
- **Issue:** the file's `test_hoisted_copy_constants_match_the_literals_pinned_here` compares each hoisted detail with its retyped literal. Without a row for `MT5_SERVER_MISMATCH_DETAIL` the new retyped literal would only be compared at the wire, not against the constant.
- **Fix:** one added comparison, same shape as its neighbours.
- **Commit:** ea8586caf

**3. [Rule 1 - fixture description] C4 `sites` text updated**
- The fixture's C4 `sites` description said only "`except Mt5AccountMismatchError`"; it now says the arm carries two cases, one per half. No other site or case is changed.
- **Commit:** ea8586caf

No other deviation. The connect-step pin sits inside the existing describe "the two new MT5 key codes are named, not UNKNOWN", whose title predates it; not renamed (surgical).

## Ship note (for the ship step, not done here)

The phase ships as ONE PR carrying plans 01 to 07 and the migration. The ship deletes the six `TODOS.md` entries `[225-MT5-SERVER-MISMATCH-TRANSIENT-COPY]`, `[225-VENUE-SERVER-NORMALISED-CHECK]`, `[225-SWAP-LOCKSET-PIN]`, `[251-FLAG-WRITE-FAILURE-LOG]`, `[253-BINANCE-SYMBOLS-ON-PUBLIC-FLAGS]` and `[252-SINGLEKEY-OPTIONS-CASH]` and names each in the CHANGELOG entry (TODOS rule b). CHANGELOG Notes carry the residuals: the single-key page keeps the stored mark-to-market and smoothed toggles of an options book; the anon read of `data_quality_flags` is gated at the writer only (CI does not run the PostgREST-as-anon read); the `COLLATE "C"` CHECK admits an upper-case non-ASCII server; the worker's `error_kind` for a server mismatch stays `unknown` (it retries like `transient`); the dashboard key forms show the detail sentence, not the card. TODOS.md, CHANGELOG.md, VERSION and package.json are untouched.

## Known Stubs

None.

## Threat Flags

None. The only new wire surface is the static `MT5_SERVER_MISMATCH` body, pinned equal to a retyped literal in both languages (T-265-16); the adapter twin pins the worker's non-permanent classification (T-265-17). No package was added (T-265-SC).

## Self-Check: PASSED

Commits ea8586caf, f4cff1be7 and bd6ceaa88 are ancestors of HEAD; all eight modified files exist and are committed; the neutered files (`services/job_worker.py`, `routers/exchange.py`, `src/lib/wizardErrors.ts`, the fixture) are byte-equal to their backups (`cmp` exit 0) and show no diff against HEAD.
