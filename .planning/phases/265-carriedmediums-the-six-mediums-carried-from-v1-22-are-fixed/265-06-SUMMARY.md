---
phase: 265-carriedmediums-the-six-mediums-carried-from-v1-22-are-fixed
plan: 06
subsystem: mt5-validation
tags: [mt5, wizard-errors, venue-wire-code, retryable-copy]
requires: []
provides:
  - "wire code MT5_SERVER_MISMATCH (424, recoverable) for a session on another broker server or none"
  - "wizard card KEY_MT5_SERVER_MISMATCH, resolved by machine code before the substring cascade"
affects:
  - analytics-service/routers/exchange.py
  - src/lib/wizardErrors.ts
tech-stack:
  added: []
  patterns: ["static user-facing detail swept against every cascade needle", "wire code lifted onto seamCode and resolved by VENUE_WIRE_CODE_TO_VERDICT"]
key-files:
  created: []
  modified:
    - analytics-service/services/closed_sets.py
    - analytics-service/routers/exchange.py
    - analytics-service/tests/test_mt5_validate.py
    - analytics-service/tests/test_raw_5xx_census.py
    - analytics-service/tests/test_mt5_server_known.py
    - src/lib/wizardErrors.ts
    - src/lib/wizardErrors.test.ts
    - src/lib/seam-venue-vocabulary.invariant.test.ts
    - src/lib/wizardKeyRosters.test.ts
    - src/lib/dialog-envelope.invariant.test.ts
decisions:
  - "Founder ruling 2026-12-06, 'New retryable message (Recommended)': distinct recoverable code, never MT5_WRONG_SERVER, never {valid: true}"
  - "Not in OUR_DEFECT_KEY_ERROR_CODES: the cause is not established as ours, and the card claims no notification"
  - "Dashboard key forms keep the sentence-only treatment (no new named 424 arm in recogniseValidateAndEncryptCode)"
metrics:
  completed: 2026-12-06
  tasks: 3
status: complete
verified_at_sha: b6ac598316098bf6f360b1c7ad3c7dd29ef157d4
drift_subjects:
  - analytics-service/routers/exchange.py
  - analytics-service/services/closed_sets.py
  - src/lib/wizardErrors.ts
actuals:
  tokens: 60000
  tasks: 3
  commits: 3
plan_head_before: 03f5e472a29175050e1ddad863380b0ae26001dc
plan_head_after: b6ac598316098bf6f360b1c7ad3c7dd29ef157d4
---

# Phase 265 Plan 06: MT5 server mismatch gets its own retryable answer Summary

A wizard MT5 validation whose session reports another broker server, or none, now answers 424 `MT5_SERVER_MISMATCH` (`recoverable: true`, static detail) instead of `NETWORK_UNAVAILABLE`, and the wizard connect step and rotate-secret dialog render a dedicated `KEY_MT5_SERVER_MISMATCH` card instead of the network-timeout card.

## Commits

| Task | Commit | What |
|------|--------|------|
| 1 (tracer) | 87e27f164 | detail constant, router raise, four restated router pins, wizard member + card + verdict row, new classify tests, table-size pins 105 -> 106 |
| 2 | b0a653cc2 | `EXPECTED_SUBCLASS_CONSTRUCTION_SITES` 28 -> 29, cascade-needle sweep for the new detail |
| 3 | b6ac59831 | rotate-secret roster entry, emitted-codes roster, two frozen key rosters, dialog-envelope pin 39 -> 40 |

## The exact copy added

Detail (`MT5_SERVER_MISMATCH_DETAIL`, `services/closed_sets.py`, forwarded verbatim by the dashboard key forms):

> We signed in, but your broker reported a different server name than the one you entered, or reported none. Check the server name against your MT5 login window, character for character. If it matches, submitting it again can end here too.

Card `KEY_MT5_SERVER_MISMATCH` (`src/lib/wizardErrors.ts`):

- title: "Your broker reported a different server than the one you entered."
- cause: "We signed in, but the session your broker opened reported a different server than the one you entered, or reported none, so we stored nothing. A misspelt server name ends here, and from here a correct one can look the same."
- fix[0] (connect surface only): "Check the server name against the one shown in your MT5 login window, character for character, and submit again if it differs."
- fix[1] (every surface): "If it matches, try again in a few minutes. If it keeps happening, send the correlation id below through the contact form."
- fix[2] (connect surface only): "Your draft is saved."
- actions `["clear_and_retry", "request_call"]`, docsHref `/security#readonly-key`.

No interpolated text, no server value, no "notified"/"alerted", no claim nothing reached the broker, no claim the name is wrong. It covers both refusals (`assert_expected_server` refuses a different server and a missing one). The two MQL5 pages the `assert_expected_server` docstring cites (`mt5login_py`, `mt5accountinfo_py`) were read there; the copy claims only that `account_info().server` differed or was absent.

## PROOF-01 evidence (verbatim)

Router neutered (new raise deleted from a byte backup so the shared `NETWORK_UNAVAILABLE` raise answers again), RED for all 7 cases (4 tests, no-server parametrised x4):

```
7 failed, 127 deselected in 6.33s
   7 E       AssertionError: assert 'NETWORK_UNAVAILABLE' == 'MT5_SERVER_MISMATCH'
FAILED tests/test_mt5_validate.py::test_mt5_server_changing_after_the_probe_fails_closed_transient
FAILED tests/test_mt5_validate.py::test_mt5_server_changing_before_the_short_circuit_verdict_fails_closed_transient
FAILED tests/test_mt5_validate.py::test_mt5_session_on_another_server_fails_closed_transient
FAILED tests/test_mt5_validate.py::test_mt5_session_reporting_no_server_fails_closed_transient[   ]
FAILED tests/test_mt5_validate.py::test_mt5_session_reporting_no_server_fails_closed_transient[]
FAILED tests/test_mt5_validate.py::test_mt5_session_reporting_no_server_fails_closed_transient[absent]
FAILED tests/test_mt5_validate.py::test_mt5_session_reporting_no_server_fails_closed_transient[None]
```

Restore: `cp` from the backup, `cmp` printed nothing, `cmp exit=0`; GREEN: `7 passed, 127 deselected in 6.15s`.

Wizard neutered (the `MT5_SERVER_MISMATCH` row of `VENUE_WIRE_CODE_TO_VERDICT` removed), RED, and the failure shows the harm the row prevents (the cascade turns the retryable refusal into the permanent wrong-server card):

```
FAIL  src/lib/wizardErrors.test.ts > [225-MT5-SERVER-MISMATCH] the wire code resolves to its own recoverable card > seamCode MT5_SERVER_MISMATCH wins over a message that would cascade elsewhere
AssertionError: expected { code: 'KEY_MT5_WRONG_SERVER', …(1) } to deeply equal { …(2) }
Tests  1 failed | 342 passed (343)
```

Restore: `cp` from backup, `cmp exit=0`; GREEN: `Test Files 1 passed (1)`, `Tests 343 passed (343)`.

Cascade-needle pin neutered (the words "broker server" appended to the detail in `closed_sets.py` from a byte backup):

```
E       AssertionError: MT5_SERVER_MISMATCH_DETAIL collides with cascade needle(s) ['broker server']
1 failed, 20 deselected in 5.91s
```

Restore: `cp`, `cmp exit=0`; GREEN: `21 passed, 9 warnings in 6.27s` (whole `test_mt5_server_known.py`).

Pre-fix RED of the restated router pins, before the raise existed: `AssertionError: assert 'NETWORK_UNAVAILABLE' == 'MT5_SERVER_MISMATCH'`, and the module failed to import `MT5_SERVER_MISMATCH_DETAIL` before the constant existed.

Roster and count moves are measurement pins; their RED is the pre-edit failure messages, measured with the new code live and the pins unmoved:

- `dialog-envelope.invariant.test.ts`: `expected 40 to be 39`
- `seam-venue-vocabulary.invariant.test.ts`: derived emitter set held 53 codes against 52 typed (`expected [ 'ADAPTER_INIT_FAILED', …(52) ] to deeply equal [ 'ADAPTER_INIT_FAILED', …(51) ]`); `DERIVED_FLOOR` stays 31 (0.6 x 53 = 31.8, floored)
- `wizardKeyRosters.test.ts`: both frozen rosters reported the derivation admitting one extra code
- `wizardErrors.test.ts` table-size guards: `expected 106 to be 105` (both literals, moved in lockstep)
- `test_raw_5xx_census.py`: `assert 29 == 28`

## Verification

- Acceptance greps: `grep -a -v '^[[:space:]]*#' tests/test_mt5_validate.py | grep -a -c 'detail == NETWORK_ERROR_DETAIL'` HEAD=17 now 13 (the four server-branch pins moved). `MT5_SERVER_MISMATCH` in `exchange.py` 3, `MT5_SERVER_MISMATCH_DETAIL` in `closed_sets.py` 1, `KEY_MT5_SERVER_MISMATCH` in `wizardErrors.ts` 4, in `test_mt5_validate.py` 10, `"MT5_SERVER_MISMATCH"` in the vocabulary invariant 1, `"KEY_MT5_SERVER_MISMATCH"` in `wizardKeyRosters.test.ts` 2.
- `pytest tests/test_mt5_validate.py tests/test_mt5_validate_parity.py tests/test_mt5_validation_park.py`: 273 passed, 1 skipped.
- Whole analytics suite (before the census move): `20 failed, 18419 passed, 104 skipped, 2 xfailed in 592.81s`. The 20 are the 19 known local-env failures (17 in `test_metrics.py`, 1 in `test_qstats_gate.py`, 1 in `test_xdist_group_is_real.py`) plus the census `test_httpexception_subclasses_and_their_sites_are_pinned` (`assert 29 == 28`), which this plan owns and then moved. After the move: `pytest tests/test_raw_5xx_census.py tests/test_mt5_server_known.py tests/test_mt5_validate.py` = 173 passed, 1 skipped. No other failure.
- mypy strict (CI command): `Success: no issues found in 150 source files`.
- TS: `npx vitest run` over `wizardErrors.test.ts`, `seam-venue-vocabulary.invariant.test.ts`, `wizardKeyRosters.test.ts`, `dialog-envelope.invariant.test.ts`, `tests/lib/validate-key-venue-transient-parity.test.ts`: 5 files, 459 passed. The parity test and contract fixture are untouched. `npm run typecheck` exit 0.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] The plan's "`[164.6.6.3 plan 06]` describe block for `KEY_MT5_SERVER_UNKNOWN`" in `wizardErrors.test.ts` does not exist**
- **Found during:** Task 1 read-first
- **Issue:** `wizardErrors.test.ts` carries no SERVER_UNKNOWN pins (they live in the dialog and step tests); there was nothing to sit beside.
- **Fix:** appended one new `describe` at the end of the file with four tests: machine code beats a cascading message, recoverable envelope, static card (no server / notified / alerted / unsent-claim / name-wrong / network fragments), and not in `OUR_DEFECT_KEY_ERROR_CODES`. The recoverable and not-our-defect tests pass pre-fix by nature of their derivation (an unknown code defaults recoverable, a Set membership is false); the classify and card tests carry the RED.
- **Files modified:** `src/lib/wizardErrors.test.ts`
- **Commit:** 87e27f164

**2. [Rule 1 - Census] Two `EXPECTED_TABLE_SIZE` literals in `wizardErrors.test.ts` (TRAP-4 and SEAMUX-04 blocks) moved 105 -> 106**
- **Found during:** Task 1 (adding the card)
- **Issue:** not named in the plan; the hand-typed size guards redden on any new copy entry.
- **Fix:** moved both to the value read off their own failure messages, with dated notes; no assertion loosened. The destructive-action scan and the unsubstantiated-claim scan both passed with the new entry present, so no exemption was added.
- **Commit:** 87e27f164

No other deviation. The four server-branch router pins keep their names (retryable still holds); every other assertion in them is byte-for-byte. `DERIVED_FLOOR` stays 31 by its stated rule. No `UpdateMt5SecretDialog.test.tsx` case was added (not in the plan's file list); the roster membership is pinned by the dialog-envelope invariant.

## Open items

- Plan 07 owns the cross-language contract fixture case, the parity counts, the additive surface pins and the STATUS_CONTRACT row, and the worker-side adapter twin pin. The worker half needed no code change (the adapter re-raises `Mt5ServerMismatchError`; `classify_exception`'s catch-all persists `unknown`, retried like `transient`).
- The admin compute-jobs page still labels that worker failure `unknown` (not changed, per the plan).
- TODOS.md, CHANGELOG.md, VERSION and package.json are untouched (orchestrator / ship own them).

## Known Stubs

None.

## Threat Flags

None. The new emitter returns a static string; no server value is formatted or logged.

## Self-Check: PASSED

Commits 87e27f164, b0a653cc2 and b6ac59831 are ancestors of HEAD; all ten modified files exist and are committed; no untracked files outside the pre-existing planning set.
