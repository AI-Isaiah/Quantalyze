---
phase: 301-utamark-the-bybit-uta-wallet-mismatch-mark-refusal-is-traced
plan: 06
subsystem: post-deploy evidence and records
tags: [bybit, uta, prod-evidence, records]
provides:
  - "301-POSTFIX-RESULT.md: SC-2 PASS and SC-3 RECORDED, read on PROD on 2026-12-22"
  - "Phase 296 names the Bybit BTC-in-anchor rule and the row that dates it"
affects: [Phase 296 BOOKVIEW]
requirements-completed: []  # PROOF-01 is milestone-wide and closes at the audit
status: complete
completed: 2026-12-30
---

# Phase 301 Plan 06: post-deploy evidence and records Summary

**The live Bybit key was marked on the first night after the deploy, with no refusal and no carried mark, and Phase 296 now names the rule.**

## Task 1, run by the main session on 2026-12-22 (read-only)

- `SC-2: PASS`, `SC-3: RECORDED`, `strategy-side: PASS`. Change day: 2026-12-21. The marker row carries the same day.
- No RETRY night and no FINDING.
- The full record is `301-POSTFIX-RESULT.md`. Its dollar figures were withheld on 2026-12-30, because this repository is public. The ratios are as read.

## Task 2, done on 2026-12-30 in the closing records

- Phase 296's goal, criterion 2 and depends-on line in `ROADMAP.md` carry the Bybit rule, as plan 06 words it.
- Phase 301's six plan rows and its progress row are current.
- The records PR number is not known yet: these records were prepared on a local branch.

## Later nights, by record

- The main session's log records the mark for 2026-12-22 (on 2026-12-23), marks through 2026-12-28 (on 2026-12-29) and the mark for 2026-12-29 (on 2026-12-30). None was read again here. The mark for 2026-12-31 was first refused as `borrow_present` and stored after v0.133.162.182.

## Known limit, not approved by the founder

A book whose ONLY key is a Bybit key that holds BTC and has never been marked shows "rebuilding" for one night if that day's BTC close is still missing after 06:00Z. `test_a_one_key_book_whose_only_key_is_left_out_has_no_curve_that_night` pins it. No such key existed on PROD on 2026-12-20. Measured against P-9 (`REQUIREMENTS.md`: a missing price or rate for one key "never puts the whole book into 'rebuilding'"), this is an exception. It has two triggers with one effect: that day's BTC close is missing for a key that holds BTC, or, since Phase 291, the ECB rate is missing for a key that holds euros. **Founder not asked yet.** It is recorded as a limit, not as an approval (`301-VERIFICATION.md` human item 5, first report).
