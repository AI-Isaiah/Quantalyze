---
phase: 279-redump-main-stays-green-between-a-migration-s-merge-and-its
verified: 2026-12-09T22:10:00Z
status: passed
score: 4/4 must-haves verified
verified_at_sha: c9a430549651c234621baf3416db34e27ef2f1cc
drift_subjects:
  - scripts/baseline-content-drift-check.mjs
  - scripts/check-baseline-currency.mjs
  - scripts/baseline-redump.mjs
  - scripts/sql-gate-subset.mjs
  - scripts/classify-changed-paths.mjs
behavior_unverified: 0
overrides_applied: 0
---

# Phase 279: REDUMP Verification Report

**Phase Goal:** The window between a migration's merge and its baseline re-dump stops turning `main` red, a merge whose only migration is DML leaves `Supabase Migrate` green, and a re-dump push that landed is reported as pushed.
**Verified:** 2026-12-09 at HEAD c9a430549651c234621baf3416db34e27ef2f1cc
**Status:** passed
**Re-verification:** No, initial verification.

## Goal Achievement

### Observable Truths (ROADMAP success criteria, the contract)

| # | Truth | Status | Evidence |
|---|-------|--------|----------|
| 1 | LEFT-03: each of the 6 red runs is attributed to a cause, and the window is closed at its root by a named, scoped verdict that still goes red on real drift (no allowlist widening) | VERIFIED | Attribution table is in 279-CONTEXT.md (six merge shas, six functions, one common cause). The `awaiting-redump` verdict lives only in the not-allowlisted branch of `checkContentDrift` (`scripts/baseline-content-drift-check.mjs` ~L1004-1035), requires the source migration to be absent from the sha-bound marker AND present in `supabase/migrations/`, and is read through the shared `judgeCarriedMarker`. Carried-source DRIFT, allowlisted functions, SNAPSHOT_ONLY and an unreadable or sha-mismatched marker still end red (self-test arms AWAITING-C, -D, -E, -G, -J; E2E-FILES 4-6; WR-01 to WR-03). `CONTENT_DRIFT_ALLOWLIST` is unchanged (still 3 rows, no diff lines on `snapshotHash`, `candidateHash`, `capturedAt` or the floors versus the phase base). I replayed trees `07fd2c9c1` and `7b26ee804` through `checkRepo` with the post-fix gate: each read `ok true, findings 0, measureFails 0`, with exactly the attributed function (`first_hop_enqueue_sweep/0`, `enqueue_ledger_refresh_for_strategies/0`) awaiting. The fix reads the merge tree, so it is independent of job ordering. |
| 2 | OPSA-03: byte-equal `baseline.sql` with a moved marker composes a marker-only commit (or a named no-op) and ends green | VERIFIED | `compose` has a `markerOnly = oldSha === measured.dump_sha256` branch (`scripts/baseline-redump.mjs` L1460) that never writes `baseline.sql`, stages and judges `STAGED_PATHS_MARKER_ONLY` (five paths), uses marker-only title, CHANGELOG entry and BASELINE.md section, and prints `baseline-redump compose: marker-only (dump byte-equal) ...`. `redump-dump` sets `changed=true` when the marker moves (L1293), so `redump-push` is reached with no workflow edit (`.github` untouched). Neutering `markerOnly` to `false` turned three arms RED (the composeAndPush arm, the wording arm, the skip-token arm). The SUMMARY's real-gate probe records the three real gates exiting 0 and `replay=1 -> 0` on a composed marker-only tree. |
| 3 | OPSA-04: before the moved/unmoved check, a fetched tip equal to the run's own HEAD is treated as pushed; the arm is RED on today's code; `EXPECTED_ASSERTIONS` grows by one | VERIFIED | `composeAndPush` (L1645-1654) compares `fresh === own` before the `fresh === base` and retry branches, logs the non-zero exit, emits `committed=true` then `pushed=true`. Commit `7a3e814f6` moves `EXPECTED_ASSERTIONS` 201 to 202 (exactly +1) with the landed-push arm. Neutering to `fresh === own && false` made that arm go RED, and the count line read `SELF-TEST FAILED: 216 assertion(s) run`. |
| 4 | PROOF-01: every gate goes RED on a neutered copy, is restored with `cp` then `cmp`, goes GREEN; each step is recorded verbatim in the SUMMARY | VERIFIED | SUMMARYs 01, 02 and 03 record N1-N24 with the neuter edit, command, RED line, `cmp` result and GREEN line. REVIEW-FIX records the neuter and restore for WR-01 to WR-04. I re-ran three neuters of my own against `baseline-redump.mjs` (own-HEAD block, `markerOnly`, `judgeDriftLine` awaiting-offsets-findings) and one against the drift gate (awaiting condition `if (false)`). Each went RED on its named arm. Each restore was a `cp` from a scratchpad backup followed by `cmp` (exit 0), and each file read GREEN afterwards. Working tree is clean (`git status` empty after my probes). |

**Score:** 4/4 truths verified, 0 present-but-behavior-unverified.

The decision override recorded in ROADMAP (WR-04) also holds. `derivePush` in `scripts/sql-gate-subset.mjs` calls `predecessorVerdict(pushRange.sha, fetchPredecessor)` strictly. `classify-changed-paths.mjs` changes only a docblock. The contract test pins that no production caller passes the opt-in.

### Behavioral Spot-Checks (all re-run by me at HEAD)

| Behavior | Command | Result | Status |
|----------|---------|--------|--------|
| Content-drift gate self-test | `node scripts/baseline-content-drift-check.mjs --self-test` | `67 assertions (declared 67)`, exit 0 | PASS |
| Content-drift gate on the real corpus | `node scripts/baseline-content-drift-check.mjs` | `findings 0`, `awaiting-redump 0`, exit 0 | PASS |
| Re-dump self-test | `node scripts/baseline-redump.mjs --self-test` | `216 assertion(s)`, exit 0 | PASS |
| Currency self-test (shared marker reader) | `node scripts/check-baseline-currency.mjs --self-test` | `49/49`, exit 0 | PASS |
| SQL gate subset self-test | `node scripts/sql-gate-subset.mjs --self-test` | `29/29 rows, 94/94 assertions` | PASS |
| Changed-path classifier self-test | `node scripts/classify-changed-paths.mjs --self-test` | `25/25` | PASS |
| Baseline staleness | `node scripts/check-baseline-staleness.mjs` | `No defects` | PASS |
| Vitest, 8 files (`baseline-content-drift-allowlist`, `baseline-redump-wiring`, `baseline-wiring-claim`, `ci-docs-path-filter.contract`, `local-stack-lane-wiring`, `lint-migration-role-switch`, `sql-mutation-scope-step`, `mutation-runner-floors`) | `npx vitest run ...` | `Test Files 8 passed (8)`, `Tests 351 passed (351)` | PASS |
| Two historical red merge trees replayed | probe over `git archive` extracts of `07fd2c9c1` and `7b26ee804` | both `ok true`, one awaiting row each, no finding | PASS |

### Required Artifacts and Key Links

| Artifact or link | Status | Details |
|------------------|--------|---------|
| `judgeCarriedMarker` exported from `scripts/check-baseline-currency.mjs`, imported by the drift gate (L180) | WIRED | One parser shared by lane, compose and gate (no second parser). Currency self-test 49/49. |
| Drift gate `report()` prints `awaiting-redump N` on every run, consumed by `judgeDriftLine` through `DRIFT_AWAITING_RE` | WIRED | Contract arm judges the gate's real `report()` output with the real judge. An absent or repeated awaiting line is MEASURE_FAIL. `findings N > 0` refuses whatever the awaiting count. |
| `compose` markerOnly branch to `STAGED_PATHS_MARKER_ONLY` and `judgeStagedSet` | WIRED | The six-path rule for a full re-dump is unchanged. |
| `composeAndPush` own-HEAD check before `fresh === base` | WIRED | See truth 3. |
| `redump-dump` `changed` output to `redump-push` | WIRED | Marker move alone yields `changed=true` (L1293); the workflow is unedited. |

### Requirements Coverage

| Requirement | Source Plan | Description | Status | Evidence |
|-------------|-------------|-------------|--------|----------|
| LEFT-03 | 279-01, 279-03 | Window closed at the root by a named, scoped verdict; red on real drift | SATISFIED | Truth 1. Listed in REQUIREMENTS.md L113 and in the traceability table (L219). |
| OPSA-03 | 279-02 | DML-only merge leaves Supabase Migrate green via marker-only commit or named no-op | SATISFIED | Truth 2. REQUIREMENTS.md L128, L228. |
| OPSA-04 | 279-02 | Landed push with non-zero exit reported as pushed | SATISFIED | Truth 3. REQUIREMENTS.md L129, L229. |

All three IDs declared by the PLANs are present in REQUIREMENTS.md and map to Phase 279. No orphaned requirement maps to Phase 279 that no plan claims. The REQUIREMENTS.md checkbox and traceability rows still read `[ ]` and `Pending`. That is a records update for the orchestrator or ship step, not a code gap.

### Anti-Patterns Found

None blocking. No `TBD`, `FIXME` or `XXX` markers were introduced by the phase in the five source files (the stub scan matched only pre-existing prose). No Co-Authored-By trailers, per founder rule. The phase touches no `.github`, `supabase/` or `.planning`-reading source other than the listed scripts and one contract test.

### Gaps Summary

No gaps. Notes only, none of them blockers:

1. **Observational follow-ups (per 279-VALIDATION.md Manual-Only).** The next real function-changing migration merge should print `awaiting-redump 1` with exit 0 in `sql-gate-lint`. The next real DML-only merge should show the marker-only verdict in the `redump-push` log. These need a future merge and are not human_needed blockers, given the automated evidence above (six-tree replay, real-gate probe, RED/GREEN neuters).
2. **Named limits recorded by the phase.** A re-dump that never lands still reds `Supabase Migrate`, not this gate. A hand edit removing a basename from the marker is bounded by the lane replay and review (T-279-01). The shared-TEST restore path's `baseline-stale` refusal after a DML-only merge is pre-existing and manual-dispatch only. If a bot push lands with a non-zero exit AND a human merge lands on top before the fetch, the tip is a descendant, not equal, and the run reports nothing pushed. CONTEXT locks equality over ancestry.
3. **Ship obligations.** The ship PR must delete `[259-REDUMP-DATA-ONLY-RED]` and `[258-PUSH-LANDED-MISREPORT]` from `TODOS.md`, name them in the CHANGELOG entry, and tick LEFT-03, OPSA-03 and OPSA-04 in REQUIREMENTS.md.
4. **Review.** 279-REVIEW.md round 2 is clean (0 findings). Round 1's WR-01 to WR-04 are fixed with RED-first arms (drift gate 61 to 67; redump stays 216; subset 99 to 94 by deliberate arm consolidation).

---

_Verified: 2026-12-09_
_Verifier: Claude (gsd-verifier)_
