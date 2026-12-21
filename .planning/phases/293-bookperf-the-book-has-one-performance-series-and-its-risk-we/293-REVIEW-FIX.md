---
phase: 293
fixed_at: 2026-12-21T20:00:00Z
review_path: .planning/phases/293-bookperf-the-book-has-one-performance-series-and-its-risk-we/293-REVIEW.md
iteration: 1
findings_in_scope: 1
fixed: 1
skipped: 0
status: all_fixed
---

# Phase 293: Code Review Fix Report

**Fixed at:** 2026-12-21
**Source review:** `.planning/phases/293-bookperf-the-book-has-one-performance-series-and-its-risk-we/293-REVIEW.md`
**Iteration:** 1

**Summary:**
- Findings in scope: 1 (WR-02, by the orchestrator's instruction)
- Fixed: 1
- Skipped: 0

WR-01 and every Info item were not in scope for this round (WR-01 is routed by the orchestrator) and remain open in REVIEW.md.

**Where this ran:** in the `quantalyze-293` checkout on branch `phase-293-bookperf`, directly, because the orchestrator set that checkout as the working directory; no extra worktree or recovery sentinel was created. Verification (pytest, mypy) ran in that checkout. Nothing was pushed.

## Fixed Issues

### WR-02: The hole-segment arm never has the re-entered segment contribute

**Files modified:** `analytics-service/tests/test_allocator_equity_contributions.py` (production code unchanged)
**Commit:** 53e7107d4 (the SUMMARY record is 936d52ab5)
**Status:** fixed: requires human verification (the oracle is a hand derivation of a money-figure test)
**Applied fix:** `_hole_book` now uses a seven-day fixture (`_HOLE_DAYS`): B is priced on days 1-2 and 5-7, with the hole on days 3-4, so the re-entered unit `B` has two non-zero return days after its join day. A new arm, `test_a_key_folded_from_two_contributing_segments_carries_both_in_its_contribution`, captures `portfolio_returns`' result through a spy and asserts non-zero terms for `B#hole0` and for `B` (both days), no term for `B` on its join day, and that B's stored `contribution_ytd` equals a Carino sum written in the test from the stored `returns` and hand-derived per-day terms (it does not call `_link_ytd_contributions`). It also cross-checks that each day's hand terms add up to the stored `r`, and that B's value is not that of the pre-hole segment alone. The existing `test_a_hole_segment_is_folded_into_its_key` now exercises `_assert_sums_to_the_stored_ytd` with non-zero re-entry terms.

**Verification:** `python3 -m pytest tests/test_allocator_equity_contributions.py tests/test_allocator_equity_writer_basis.py -q` gives 208 passed. CI's mypy command over the service surface gives no issues (it does not cover `tests/`).

**PROOF-01, with one deviation to know about.** The neuter the review named (`folded[parent.get(unit, unit)] = [term]`) stays GREEN, and cannot do otherwise: `folded` is rebuilt each day and the units of one key never carry a term on the same day, so append and overwrite are equivalent. That regression named in the review is therefore not observable by any test. The neuter that drops the re-entered unit's terms went RED on the new arm (`assert got["B"] == pytest.approx(expected_b, rel=1e-9)`, obtained 0.0079266, expected 0.0269555) and on the existing hole arm's sum oracle. The compose file was restored with `cp` from a byte backup, `cmp` identical, and GREEN. Verbatim record: `293-01-SUMMARY.md`, section `## Review fix WR-02`.

---

_Fixed: 2026-12-21_
_Fixer: Claude (gsd-code-fixer)_
_Iteration: 1_
