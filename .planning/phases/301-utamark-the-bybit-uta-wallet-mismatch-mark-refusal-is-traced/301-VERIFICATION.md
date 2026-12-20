---
phase: 301-utamark-the-bybit-uta-wallet-mismatch-mark-refusal-is-traced
verified: 2026-12-20T16:30:00Z
status: human_needed
score: 9/11 must-haves verified
verified_at_sha: 6eb628cd3de9959944cae88dbe0e24c467233c0f
drift_subjects:
  - analytics-service/scripts/utamark_probe.py
  - analytics-service/tests/test_utamark_probe.py
  - analytics-service/services/equity_reconstruction.py
behavior_unverified: 0
overrides_applied: 0
human_verification:
  - test: "Plan 01 Task 3: the main session runs the merged probe ONCE on the Railway backfill worker (temporary start command, fingerprint check, immediate restore, never railway ssh, Railway variables never read), then writes 301-PROBE-RESULT.md and runs the plan's automated check"
    expected: "The check prints RUN_OK; worker-restored: yes; import-check equals fingerprint-expected (utamark 0 1 46 20 11 at the deployed commit); one verdict line per key record; label-map and target lines present; no identifying value in the file"
    why_human: "A key decrypts only inside the worker and the run touches a production worker's start command. It is a founder-approved, orchestrator-owned step (CONTEXT Q1). It has not happened, and the tooling PR is not merged."
  - test: "SC-1, PROD measurement half: read the target key's record in 301-PROBE-RESULT.md after the run"
    expected: "The two readings are named by field with the Bybit v5 doc quote (wallet-balance and Get All Coins Balance, re-read on the run day), and the measured disagreement for the live Bybit key (twb_vs_ours_all, gate_outcome, verdict token, per-class components) is on record"
    why_human: "PROD stores only the refusal token, never Bybit's own totals, so the venue side can only be measured on the worker. Until the run, SC-1 is met in code only."
  - test: "SC-2: after the fix plans land and deploy, read the live Bybit key's next nightly mark and the screen book's equity_curve row"
    expected: "The mark is written and not refused, the equity_curve row no longer carries stale_mark_carry from this key, and a real mismatch still refuses the mark by name with no widened tolerance"
    why_human: "Not covered by plan 01. By founder ruling (CONTEXT Plan order) the fix, the Q2 BTC-in-anchor change with its basis-change marker and the open-profit correction are planned only after the probe output is back, by re-running plan-phase for 301. It needs PROD state to observe."
  - test: "SC-3: after the fix, re-read the key's anchor and its holdings contribution"
    expected: "Their difference (about $19,744 on the 2026-12-20 baseline) is recorded with its cause"
    why_human: "Not covered by plan 01. Carried to the fix plans, and it needs the PROD re-read after the fix."
  - test: "Judgment-tier prohibitions (unverified-prohibition, human review recommended): the plan's six must_haves.prohibitions carry status unresolved, verification judgment (spec-less fallback)"
    expected: "On review of the merged diff and the Task 3 run record: no write path, no amount or id in output, no widened tolerance, no services/routers/models change, no fix code, and no railway ssh or variable read"
    why_human: "These are judgment-tier, so they get a non-authoritative LLM verdict here, never a silent pass. The code-side evidence is below (all hold on the committed code). The run-side ones (the single run, the restore, no variable read) can only be judged after Task 3."
---

# Phase 301: UTAMARK Verification Report (plan 01 only, as executed so far)

**Phase Goal:** Find why the stored UTA wallet reading and the mark disagree for the live Bybit key (nightly mark refused with `uta_wallet_mismatch` since 2026-11-30), fix the cause so the key marks every night with no carried mark, and, widened by the founder on 2026-12-20, count its BTC in the anchor.
**Verified:** 2026-12-20
**Status:** human_needed
**Re-verification:** No, initial verification
**Scope of this verdict:** only what plan 01 claims. Plan 01 Tasks 1 and 2 (the read-only probe and its PROOF-01 gates) are done. Task 3 (the one PROD run) has not happened. SC-2, SC-3 and the Q2 anchor change are carried to unplanned fix plans by founder ruling. The phase is therefore far from complete, and this report never reads `passed`.

## Goal Achievement

### Observable Truths

| # | Truth | Status | Evidence |
|---|-------|--------|----------|
| 1 | SC-1 code half: `python -m scripts.utamark_probe` prints, per Bybit key, `twb_vs_ours_all`, the replayed gate's `gate_outcome`, `gate_mismatch` with the gate's own imported tolerance constants, and every Q1 component. The two readings are named by field with the doc quote in the module docstring | ✓ VERIFIED | The docstring of `utamark_probe.py` quotes the wallet-balance page ("Account wallet balance (USD): ∑Asset Wallet Balance By USD value of each asset") and names `totalWalletBalance` against ccxt `total` priced by `_price_wallet_totals`. `_read_bybit_uta_mark(view)` is replayed in `take_snapshot` (1 hit). The tolerance is imported (`_BYBIT_UPNL_TOLERANCE_USD` / `_BYBIT_UPNL_TOLERANCE_REL`, line 448 only uses them; no literal 0.005 anywhere in the file). 70 tests pass. |
| 2 | G4: our wallet prices the non-stable coin through the view's own counted `fetch_ticker`; an unusable ticker reads `our_wallet_unpriced` and comparisons read `field-absent` | ✓ VERIFIED | `UtaReadView.fetch_ticker` is present (line 501) and wired into the gate. `test_our_wallet_prices_the_non_stable_coin` passes. I did not re-run the G4 neuter myself, but the SUMMARY's G4 block names the same arm the test names. |
| 3 | G5: one snapshot, each venue GET at most once, failures replay, `gate_replay_consistent`, and the disagreement tripwire exits 1 | ✓ VERIFIED | Neuter I re-ran (memo bypass in `UtaReadView._once`): RED with 3 failures, first `test_each_venue_read_goes_out_once_and_a_failure_replays`; restored with `cp`, `cmp` exit 0, GREEN 4 passed. |
| 4 | G3: the verdict table gives each synthetic snapshot its own token, first match wins | ✓ VERIFIED | Neuter I re-ran (`NEAR_REL` 0.002 to 0.05): RED `4 failed`, first `test_the_verdict_table[collateral_ratio_haircut]`; `cp`, `cmp` exit 0; GREEN `13 passed`. |
| 5 | G1: redaction. Only the label, run date, bounded counts, booleans, closed tokens and 3-s.f. bounded deviations can print; a planted amount never reaches stdout or stderr | ✓ VERIFIED | Neuter I re-ran (delete `and abs(x) <= DEVIATION_MAX` in `_is_deviation`): RED first `test_the_emitter_refuses_a_planted_amount_by_path[deviation_rounded]`, `1 failed, 5 passed`; `cp`, `cmp` exit 0; GREEN `6 passed`. Grep of both files for home paths and UUIDs: none. |
| 6 | G2: read-only. Write names raise before the client is touched, the database handle can only select, the module text names no write method | ✓ VERIFIED | Neuter I re-ran (`super().__getattr__(name)` to `getattr(self._inner, name)`): RED, `test_the_view_refuses_write_methods[private_post_v5_order_create]` first (6 failed, per the SUMMARY; my output shows the same first arm); `cp`, `cmp` exit 0; GREEN `8 passed`. `ReadOnlySupabase` wraps the one `api_keys` select; grep finds no `.insert`, `.update(`, `.upsert`, `.delete(`, `create_order` or `privatePost` in the script. |
| 7 | G6: `deploy_fingerprint()` is one line `utamark 0 1 46 20 11` and moves with the vocabulary | ✓ VERIFIED | Run: `utamark 0 1 46 20 11`. It is unchanged after both fixer rounds, as the SUMMARY claims. |
| 8 | PROOF-01 / SC-4 for plan 01's gates: each of G1..G6 and each fixer-round test went RED on a neutered byte copy with its named arm first, was restored with `cp` and `cmp`, and went GREEN; the neuter edit, command, RED line and GREEN line are recorded in 301-01-SUMMARY.md | ✓ VERIFIED | The SUMMARY holds a block per gate (G1 a to f, G2 a and b, G3, G4, G5 and its tripwire, G6) and per fixer finding (CR-01, WR-01 a to c, SF-H2, SF-M3, SF-M4, R2-SF-M1, R2-SF-M2). Each block has the neuter edit, a first-RED `FAILED` line with its arm, the `cmp` result and the GREEN count. I reproduced five of them (G1(a), G5, G3, G2(a), SF-M4) and all matched the recorded arm and counts. See the warning below on "verbatim". |
| 9 | Plan 01 changes no file under `analytics-service/services`, `routers`, `models`, no migration, no UI; no fix code | ✓ VERIFIED | `git diff --stat <merge-base> HEAD -- analytics-service/services analytics-service/routers analytics-service/models supabase src` is empty. The branch changes only the two new analytics-service files, planning docs and ROADMAP. |
| 10 | SC-1 run half (Task 3): the probe runs once on the Railway worker, `301-PROBE-RESULT.md` carries the records, label map and verdicts, the worker is restored | ⚠️ PENDING (human) | `301-PROBE-RESULT.md` does not exist. The tooling PR is not merged. This is not a gap in plan 01's tasks 1 and 2. It is a pending checkpoint:human-action. |
| 11 | SC-2 and SC-3: the cause is fixed and the next nightly mark is written without `stale_mark_carry`; anchor and holdings are re-read after the fix; the Q2 BTC-in-anchor change | ⚠️ PENDING (human) | Carried to unplanned fix plans by founder ruling, as the plan states. Nothing in the codebase implements them yet. `test_non_stable_collateral_stays_out_of_the_bybit_anchor` still encodes the old Phase 231 scope, as CONTEXT says it should until the fix plan. |

**Score:** 9/11 truths verified (rows 1 to 9). Rows 10 (Task 3's run, which also holds SC-1's PROD half) and 11 (SC-2 and SC-3) are pending human items, not failures. 0 are present-but-behavior-unverified.

### Required Artifacts

| Artifact | Expected | Status | Details |
|----------|----------|--------|---------|
| `analytics-service/scripts/utamark_probe.py` | the probe, `def deploy_fingerprint` | ✓ VERIFIED | 1260 lines; `UtaReadView`, `take_snapshot`, `measure_key`, `components_from_snapshot`, `uta_verdict`, `revalidate_pasted_record`, `run`, `deploy_fingerprint`, `main` all defined and used. |
| `analytics-service/tests/test_utamark_probe.py` | tracer and gates G1..G6 | ✓ VERIFIED | 1168 lines; 70 tests pass. |
| `301-PROBE-RESULT.md` | the run record | ✗ MISSING (expected, Task 3 pending) | Written by the main session after the run. |

### Key Link Verification

| From | To | Via | Status | Details |
|------|----|-----|--------|---------|
| `utamark_probe.py` | `services/equity_reconstruction.py` | `_price_wallet_totals`, `_read_bybit_uta_mark`, `_drop_bybit_dust_unpriced`, imported tolerance | ✓ WIRED | Imports at lines 85 to 93; the gate is replayed at line 1052. |
| `utamark_probe.py` | `scripts/derivegaps_probe.py` | `class UtaReadView(ReadOnlyRecordingExchange)` | ✓ WIRED | Line 456. |
| test file | script | fingerprint literal and source pins | ✓ WIRED | The pin tests pass. |

### Behavioral Spot-Checks

| Behavior | Command | Result | Status |
|----------|---------|--------|--------|
| The probe's tests | `pytest tests/test_utamark_probe.py -q -p no:cacheprovider` (from analytics-service/) | `70 passed in 14.13s` | ✓ PASS |
| Neighbouring probe suites | utamark, bybit_upnl, bybitreads, derivegaps and ccxt_implicit_contract, pin test deselected | `361 passed, 1 deselected` | ✓ PASS |
| mypy strict on the script | `mypy --strict --follow-imports=silent --config-file=pyproject.toml scripts/utamark_probe.py` | `Success: no issues found in 1 source file` | ✓ PASS |
| mypy strict on the CI surface | `mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py` | `Success: no issues found in 152 source files` | ✓ PASS |
| Fingerprint | `python -c "from scripts.utamark_probe import deploy_fingerprint as d; print(d())"` | `utamark 0 1 46 20 11` | ✓ PASS |

### Neuters re-run by this verifier (byte backup, `cp` back, `cmp`)

The backup was taken before the first edit. Each neuter was reversed with `cp` and `cmp` printed nothing (exit 0), and a final `git status` showed no change to either tracked file.

| Gate | Neuter | First RED | After `cp` and `cmp` |
|------|--------|-----------|----------------------|
| G1 | delete the `abs(x) <= DEVIATION_MAX` line in `_is_deviation` | `FAILED ...::test_the_emitter_refuses_a_planted_amount_by_path[deviation_rounded]`, `1 failed, 5 passed, 64 deselected` | `cmp=0`, `6 passed, 64 deselected` |
| G5 | add `return await call()` ahead of the memo lookup in `UtaReadView._once` | `FAILED ...::test_each_venue_read_goes_out_once_and_a_failure_replays`, `3 failed, 1 passed, 66 deselected` | `cmp=0`, `4 passed, 66 deselected` |
| G3 | `NEAR_REL` 0.002 becomes 0.05 | `FAILED ...::test_the_verdict_table[collateral_ratio_haircut]`, `4 failed, 9 passed, 57 deselected` | `cmp=0`, `13 passed, 57 deselected` |
| G2 | `super().__getattr__(name)` becomes `getattr(self._inner, name)` | `FAILED ...::test_the_view_refuses_write_methods[private_post_v5_order_create]` (four of the write-method arms failed) | `cmp=0`, `8 passed, 62 deselected` |
| SF-M4 (fixer round 1) | `totals_read=isinstance(raw_totals, Mapping)` becomes `totals_read=True` | `E AssertionError: assert 'haircut_and_index_basis' == 'unmeasured'` | `cmp=0`, `1 passed, 69 deselected` |

### Requirements Coverage

| Requirement | Source | Description | Status | Evidence |
|-------------|--------|-------------|--------|----------|
| PROOF-01 | 301-01-PLAN | every gate relied on goes RED when neutered, then GREEN after a byte restore | ✓ SATISFIED for plan 01's gates | Truth 8 and the table above. |

### Anti-Patterns Found

Greps over both new files for write methods, home paths and UUIDs found none. No finding at blocker level.

### Warnings (not gaps)

1. **"Verbatim" in PROOF-01 is satisfied by prose in places.** For some gates the SUMMARY records the neuter as a description (for example "delete the whole `UtaReadView.fetch_ticker` method") and not as a diff. The edit, the first-RED `FAILED` line with its arm, the `cmp` result and the GREEN count are all present, and every neuter I re-ran matched, so I did not treat it as a gap. A reader replaying G4 gets the edit from the description alone.
2. **SUMMARY bookkeeping is partly stale.** Its Verification table still shows `61 passed`, the plan_head_after commit predates both fixer rounds, and its mypy counts read 152 and 154 (the 154 includes the test file). The fixer sections carry the correct figures (70 tests, the same fingerprint). Review frontmatter counts are round 1's (the file says so), and its status is `clean` after round 3.
3. **An untracked `301-SECURITY.md` sits in the phase directory.** It is not part of plan 01's claims and I did not read it.
4. **The probe's reading of the live tier-list shape is untested against Bybit.** The SUMMARY says so itself: if the live reply differs from the shape taken from Bybit's page, the verdict falls to `tier_unread` or `unexplained`, with every deciding input still printed. Only the run settles it.

### Human Verification Required

See the `human_verification` list in the frontmatter: Task 3's run, SC-1's PROD measurement half, SC-2, SC-3, and the judgment-tier prohibitions that wait on the run.

### Gaps Summary

No gap was found in what plan 01 Tasks 1 and 2 claim. The probe exists, is wired to the gate it replays, is read-only and redacted by construction, and each gate I re-ran fails when neutered and passes after a byte restore. The phase goal is not yet achieved, and none of it is a defect: the PROD run (Task 3) has not happened, and SC-2, SC-3 and the Q2 BTC-in-anchor change are carried to fix plans that, by founder ruling, are planned only after the probe output is back. The status stays `human_needed` until then, and the phase must not be closed.

---

_Verified: 2026-12-20_
_Verifier: Claude (gsd-verifier)_
