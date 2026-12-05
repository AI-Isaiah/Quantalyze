---
phase: 261-unitswitchedges-the-phase-256-unit-switch-survivors-re-point
verified: 2026-12-01T17:30:00Z
status: passed
score: 3/3 must-haves verified
verified_at_sha: 7706c870aabfcca53fe6de6ff29b4680e18b7ff0
drift_subjects:
  - analytics-service/services/job_worker.py
  - analytics-service/services/unit_switch_series.py
  - analytics-service/services/nav_twr.py
  - analytics-service/services/analytics_runner.py
  - analytics-service/tests/test_unit_switch_founder_pin.py
  - analytics-service/tests/test_unit_switch_edges.py
  - analytics-service/tests/test_okx_unit_switch_edges.py
  - analytics-service/tests/test_mixed_days_unvalued_flag.py
  - analytics-service/tests/fixtures/okx_unit_switch_derive_harness.py
  - src/lib/factsheet/unit-segments.ts
  - src/app/factsheet/[id]/v2/FactsheetView.tsx
  - src/app/factsheet/[id]/v2/page.tsx
behavior_unverified: 0
overrides_applied: 0
---

# Phase 261: UNITSWITCHEDGES Verification Report

**Phase Goal:** The five Phase 256 round-3 unit-switch survivors (R3-02, R3-04, R3-05, R3-07, SF3-01) are fixed, with no movement in the founder's switched OKX account.
**Verified:** 2026-12-01 at HEAD `7706c870aabfcca53fe6de6ff29b4680e18b7ff0`
**Status:** passed
**Re-verification:** No, initial verification

## Goal Achievement

### Observable Truths (ROADMAP success criteria)

| # | Truth | Status | Evidence |
|---|-------|--------|----------|
| SC-1 | Each of R3-02, R3-04, R3-05, R3-07, SF3-01 has a test RED on the Phase 256 code and GREEN after the fix | VERIFIED | See "Independent RED/GREEN reproduction" below. |
| SC-2 | The founder's switched account's figures do not move (pinned arm on the measured shape, strategy and key mode) | VERIFIED | `tests/test_unit_switch_founder_pin.py` (3 arms: strategy derive, key derive, builder) passes at HEAD **and** on the Phase 256 production code. Its docstring records the literals as captured once on the merge-base. The N-SC2 neuter turns all 3 arms RED (261-07 SUMMARY). |
| SC-3 | PROOF-01 recorded verbatim in the plan SUMMARYs | VERIFIED | All seven SUMMARYs carry neuter, RED, `cp`/`cmp` restore and GREEN blocks. The 261-07 SUMMARY assembles the whole-phase table. |

**Score:** 3/3 truths verified, 0 behavior-unverified.

### Independent RED/GREEN reproduction (SC-1)

I did not rely on the SUMMARYs. I built a throwaway copy in the scratchpad: HEAD tests and fixtures, with the four changed production files (`job_worker.py`, `unit_switch_series.py`, `nav_twr.py`, `analytics_runner.py`) swapped back to merge-base `90f5c9ce`. Running the phase's four new test modules gave **63 failed, 15 passed**. The failures fall in the five survivors as follows.

| Survivor | RED on the Phase 256 code | Failure kind |
|---|---|---|
| R3-02 | `TestARepointedKeyOnTheSameAccountKeepsItsSwitch` (both arms) | Behavioural: the derive returns FAILED with `unit switch: ambiguous_boundary` inside the window; beyond it "the stored switch was silently lost". The binding and leak arms also fail. |
| R3-04 | `TestAFirstMarkInsideTheMoveIsNeverReadAsZero` | Behavioural: `estimated_days` is None, and the mark-day withhold is missing. The builder arms fail on the signature, and the SUMMARY records the measured +0.00000 % against an oracle of +1.26279 %. |
| R3-05 | `TestADepositBeforeTheFirstMarksReadIsCountedInIt` | Numeric: `3.4827e-05` against `3.5001e-05`. |
| R3-07 | `TestAKeyWithNoMarkBeforeTheCoinIsEstimatedFromHoldings` and the builder estimate arms | Behavioural: `estimated_days` is absent, `mixed_days_unvalued` is not a guard key. |
| SF3-01 | `TestTheMixedFromDaySurvivesTheBillsWindow` (4 arms), `TestMixedDaysUnvaluedSurvivesTheBillsWindow` | Behavioural: `mixed_from_day` is not in the record. |

The founder pin and the census arms that must not move are **not** in the failure list, so they pass on the old code too. That is the SC-2 contract: byte-equal before and after.

Caveat, recorded and not blocking: some builder-level REDs fail on the new keyword signature, not on a wrong value. The SUMMARYs separately record the value-level defect measured on the 256 code for each of those, and the derive-level arms above fail on values.

### Required Artifacts

| Artifact | Status | Details |
|---|---|---|
| `services/job_worker.py`: `_account_binding` (HMAC-SHA256, `INTERNAL_API_TOKEN`, domain-separation prefix `unit_segments.account_binding.v1`), `_binding_matches` (`hmac.compare_digest`), either-binding accept in `_read_stored_unit_segments`, `account_binding` written in `_unit_segments_payload`, `_stored_mixed_from_day`, 06:00Z fail-closed rule | VERIFIED | Read in code; wired into both modes. A named warning with a closed token carries no digest, uid or key id. |
| `services/unit_switch_series.py`: estimate regime/horizon, first-mark-on-mixed-day, R3-05 early-run flow | VERIFIED | Covered by `test_unit_switch_edges.py` (16 passing). |
| `services/nav_twr.py`, `analytics_runner.py`: `mixed_days_unvalued` guard key | VERIFIED | `test_mixed_days_unvalued_flag.py` passes. |
| `src/lib/factsheet/unit-segments.ts`, `FactsheetView.tsx`: `estimatedDays` parse and note | VERIFIED | vitest 3 files, 108 tests, passing. |
| No migration or SQL | VERIFIED | `git diff 90f5c9ce HEAD -- supabase` is empty. |

### Key Link / Data-Flow

- Derive -> builder: `flow_instants`, `usd_marks_read_at`, `mixed_from_day` and `coin_value_by_eod` are passed at the `_book_switched_series` call.
- Builder -> record -> TS parser -> masthead line: `estimated_days` flows through `parseUnitSegments` into `UnitSwitchDisclosure`. The render arms use two fixtures and no literal unit or date.
- Key mode keeps the re-ruled fallback: `unpriced = list(coin.unpriced_days)` appears once. A compose test pins it against `key_inputs_mismatch`.

### Behavioral Spot-Checks (run by me, from `analytics-service/` as instructed)

| Check | Result | Status |
|---|---|---|
| pytest, the 13 listed files | `660 passed, 7 warnings`, exit 0 | PASS |
| mypy strict (CI command) | `Success: no issues found in 150 source files` | PASS |
| vitest (`unit-segments.test.ts`, `FactsheetView.unit-switch.test.tsx`, `page.public-cache-key.test.tsx`) | `3 passed (3)` files, `108 passed (108)` tests | PASS |

### Requirements Coverage

No requirement IDs map to this phase (routed review survivors from Phase 256), so there are no orphans.

### Anti-Patterns

No `TBD`, `FIXME` or `XXX` was added in `analytics-service/services` or `src`. Review rounds 1 to 3 are closed (`261-REVIEW.md` status `clean`). The round-1 CR-01, CR-02, WR-01 and SF1-01 fixes are in the diff. Round-1 ruling WR-01 (fail closed at 06:00Z) is implemented and has RED-capable tests. Ruling WR-02 (accepted, no code) is consistent with the code: a missing holdings day withholds the run and flags `mixed_days_unvalued`.

### Warnings (not gaps)

1. **Merge-time cache key hazard (action for whoever merges).** The branch moves `factsheet-v2-payload` from v32 to v33 for the new required `estimatedDays`. `origin/main` is **already at v33** from another phase, so both sides carry an identical line and git will merge it **without a conflict**. After the merge, any v33 cache entry written by main's code lacks `estimatedDays`, and `unitSwitchEstimatedNote` calls `days.length` on it. The key must be re-keyed to **v34** at merge. This is also in the 261-03 and 261-07 SUMMARYs, but nothing in CI will catch it. `page.public-cache-key.test.tsx` and the other cache-key pins (`fetch-and-build-payload.ts`, `[token]/page.cache-isolation.test.tsx`) must move with it.
2. **Known limits, recorded and not fixed (CONTEXT-ratified):** per-key marks after a re-point; a secret rotation together with a re-point before the next derive; a pre-261 record whose coin bills have already aged out has no stored mixed-from day; a key connected mid-move gets the withheld-and-flagged fallback (WR-02).

### Human Verification

None required by code-checkable criteria. The founder pin proves in code that the measured shape does not move. The coordinator's planned PROD reading (the founder account after the first nightly derive on the new code) is a post-deploy confirmation of SC-2 that no code check can replace. It does not gate the verdict. The expected reading is no `estimated_days`, no `withheld_days`, `unit_segments` unchanged apart from the additive `mixed_from_day` and `account_binding` keys, and headline unchanged.

## Gaps Summary

No gaps. All five survivors are RED on the Phase 256 production code and GREEN at HEAD, the founder pin is byte-stable across both, and PROOF-01 is recorded. Before merge, bump the payload cache key to v34.

---

_Verified: 2026-12-01T17:30:00Z_
_Verifier: Claude (gsd-verifier)_
