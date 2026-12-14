---
phase: 275-optionreplay-a-deribit-options-book-that-cannot-be-replayed
status: passed
score: 4/4
verified: 2026-12-14
verified_at_sha: 63cb7b912234f0881fea4c6839c802412e13dea6
drift_subjects:
  - analytics-service/services/deribit_txn.py
  - analytics-service/tests/test_deribit_assignment.py
---

# Phase 275 OPTIONREPLAY — Verification

The phase closes as met by Phase 252 plan 08, by founder rulings D-01 and D-02 of 2026-12-14 (`275-CONTEXT.md`). Every success criterion below is checked against the ROADMAP text as corrected on 2026-12-14.

| # | Criterion | Verdict | Evidence |
|---|---|---|---|
| 1 | A read-only worker count is taken and recorded before any worker run | passed, as corrected by D-01 | No worker run was taken, so no count was owed before one. D-01 dropped the count because nothing refuses any more (CONTEXT R-1, R-2, R-5). |
| 2 | Key C's book curve carries replayed option values, or a refusal by name, and no smoothed value or cash-basis day above +50% from the failed replay | passed | R-1: key C's `key_inputs` reads `options_basis=smoothed_mtm` with no `options_cash_basis`. R-3: the book curve's only days above +50% are key A's 2025-07-13 and 2025-08-05 (185 D-14). Key C's three per-key days above +50% on the smoothed basis are accepted as named by D-02. |
| 3 | Each of the 189 spec's three row shapes is handled as the spec states, with a test per shape, and every worker run carries the founder's recorded approval | passed | The CONTEXT shape table maps each shape to its code and its tests. There were no worker runs. |
| 4 | PROOF-01: every gate goes RED on a neutered copy with its named arm, is restored from a byte backup and goes GREEN, recorded verbatim | passed | `275-01-SUMMARY.md` Task 1: N1, N1b, N2, N3 and N4, each RED by name, each restored with `cp` and `cmp` exit 0, then GREEN at 27 passed. |

## Requirement

VDATA-02: met, as corrected on 2026-12-14 (D-01).

## Not verified

- That Phase 252's member m3 is key C is inferred from the composite's membership and from R-1, not read from the probe (CONTEXT R-5). The criterion rests on R-1 and R-3, which are direct readings, not on this inference.
- Whether key C's three accepted days are economically real was not investigated. D-02 accepts them as named.
