---
phase: 302-nocapday-the-no-capital-omission-names-its-day
verified: 2026-12-23T00:34:35Z
status: human_needed
score: 4/4 roadmap success criteria verified (criterion 2 on the held UI branch, not on main)
scope: whole phase (plan 01 backend, plan 02 UI)
verified_at_sha: 74d893e548e6513548c3c9d3565202c80924b51b
ui_verified_at_sha: c0ae8572ed6db02230f0af023dba7fa4b505e039
drift_subjects:
  - analytics-service/services/job_worker.py
  - analytics-service/services/allocator_equity_compose.py
  - analytics-service/services/allocator_equity_derive.py
  - analytics-service/services/broker_dailies.py
  - analytics-service/tests/test_derive_allocator_equity_job.py
  - analytics-service/tests/test_allocator_equity_terminals.py
  - src/lib/aum-breakdown.ts
  - src/lib/queries.ts
  - src/lib/queries.test.ts
  - src/app/(dashboard)/allocations/components/NotInAumList.tsx
  - src/app/(dashboard)/allocations/components/NotInAumList.test.tsx
behavior_unverified: 0
overrides_applied: 0
re_verification:
  previous_status: gaps_found
  previous_score: 2/4
  previous_verified_at_sha: 3d2774f63aed5a7cc3745de3dd0db53441667bca
  gaps_closed:
    - "SC-4: neuter N9 goes RED again, on the added arm [never_funded]"
    - "SC-2: was not yet due, now built on the held UI branch"
  gaps_remaining: []
  regressions: []
human_verification:
  - test: "Founder decides what the Not in AUM line prints for a nonpositive key when the day is null (not known)"
    expected: "Either the built form is accepted ('no capital since —: the account's equity is zero or below.') or a different wording is ruled"
    why_human: "Product copy. Criterion 2 allows no new copy and does not say what a null day prints. By 302-CONTEXT D-04 limit 1 this is the usual case, not the rare one. Recorded in 302-02-SUMMARY.md."
---

# Phase 302: NOCAPDAY Verification Report (whole phase)

**Phase goal:** a `nonpositive` key omission says which day the account's capital ended, and My allocation prints 288's no-capital line for it.
**Verified at:** backend `74d893e548e6513548c3c9d3565202c80924b51b` (`phase/302-nocapday`), UI `c0ae8572ed6db02230f0af023dba7fa4b505e039` (`origin/ship/302-nocapday-pr-b`).
**Status:** human_needed. All four criteria hold in the code and no gap is left. One founder question is open.
**Re-verification:** Yes. The first report (this file at `e0e9d1ed9`) covered plan 01 only and found one gap.

**Not live yet.** Neither half is on `main`. PR-A (#1585) is open. PR-B (#1591) is held by design until Phase 155.2 passes and #1564 merges, so nothing prints on My allocation until then.

**Since then (2026-12-24):** PR-A's code is on `main`, line for line, through #1662 (v0.133.162.124); #1585 itself was closed. PR-B is still held. The verdict above is unchanged, and the production row has not been read.

## Observable truths

| # | Criterion | Status | Evidence |
|---|---|---|---|
| 1 | Every `nonpositive` entry carries the day, or not known; never invented, never the run day | VERIFIED | Services unchanged since `ddf0f332f`; tests green at HEAD; N9, N10 and N15 re-run here |
| 2 | My allocation prints 288's line with the day; `S3_AWAITING_RULING.omission` is empty | VERIFIED on the held branch | Traced and tested below |
| 3 | Nothing else in the compose moves | VERIFIED | Carried from the first report; the service files it compared have not changed |
| 4 | PROOF-01: every gate goes RED when neutered | VERIFIED | The N9 gap is closed; three backend and three UI neuters re-run here |

**Score:** 4/4.

## Criterion 4: the gap is closed

`git diff ddf0f332f HEAD -- analytics-service` shows one change: the 9-line arm `[never_funded]` in `test_derive_allocator_equity_job.py`. No production line moved.

Reproduced on a copy exported from HEAD, with both touched test files, restored from a byte backup with `cmp` silent each time.

| Step | Result |
|---|---|
| Worktree at HEAD | `283 passed, 3 warnings in 7.21s` |
| **N9**, the final `return None` to `return min(pnl)` | **RED on `[never_funded]`, and on no other arm** |
| N10, the terminal day or a clock stands in for unknown | RED, 14 arms, `[no_terminal]` first |
| N15, drop the later-P&L clause | RED, `[position_still_open_after_the_balance_was_gone]`, `[funded_again_and_lost_within_one_day]` |
| Copy after the last restore | 282 passed |

In the copy `test_working_holder_status_set_matches_ts_and_sql` always fails, because it reads files outside `analytics-service`. It is left out of the rows above and passes in the worktree. The other recorded backend neuters were not repeated: the first verification re-ran N1 to N8, N11 and N12 on these same service files, and N13 and N14 stand on the SUMMARY's record.

## Criterion 2: the line, traced

1. **Stored field.** The compose writes `day` on `nonpositive` entries of `payload.key_omissions`.
2. **Reader.** `readKeyOmissions` (`queries.ts`) keeps `day` for `nonpositive` only. A null, absent, non-string or non-calendar day reads `null`, and the key stays named.
3. **Page.** The payload's `keyOmissions` goes through `AllocationDashboardV2.tsx` into `NotInAumList`.
4. **Line.** `OMISSION_LINE.nonpositive` is `allocation.not-in-aum.no-capital`, and its switch case passes the stored day to the registry entry. A `no_capital_exited_keys` line already uses that entry, so the sentence is the same.
5. **No new copy.** `degrade-warnings.ts` is not in the diff. `S3_AWAITING_RULING` is derived from the mapping tables and its `omission` list is empty. One arm asserts `[]`, another that every omission reason prints one line end to end.
6. **Degrade-scan ledger.** It already listed this id for this file, so it needed no edit. Its test is green.

Run on a copy of the UI branch, with the five test files plan 02 names:

| Step | Result |
|---|---|
| UI branch as pushed | `343 passed (343)` |
| B1, the mapping back to `"awaiting"` | RED, 3 failed, including the line-with-its-day arm and the awaiting-list arm |
| B2, the reader drops `day` | RED, 5 failed, all five day shapes |
| B5, a stand-in day for `null` | RED, 1 failed, `a nonpositive entry whose day is not known prints the line with a dash, never a day` |
| After the last restore | `343 passed (343)` |

B3, B4 and B6 are recorded in 302-02-SUMMARY.md and were not repeated here.

## Criteria 1 and 3 at HEAD

- **Criterion 1.** `_no_capital_since` returns only a stored P&L day or `None` and takes no clock or run day. Its one caller fills one map, which the compose copies onto `nonpositive` entries only, so an unproven day is written `null`. The first report also checked it against an independent forward roll of 300,000 random rows with no disagreement.
- **Criterion 3.** The first report's comparisons (529 and 216 payload pairs, 0 differences with `day` set aside) were made on service files byte-identical to HEAD. They still stand and were not re-run.
- **PR-A carries the same code.** `analytics-service` is the same git tree, `60c104a74538a9445b893cf50ee4aed4c807e5a7`, on `phase/302-nocapday` and `origin/ship/302-nocapday-pr-a`. `origin/main` has not changed `analytics-service` since this branch's base.

## Requirement and scope of the runs

PROOF-01 is satisfied. mypy, `tsc`, eslint and the full suites were not run here; CI covers them.

## Human verification required

### 1. What the line prints when the day is not known

**Test:** the founder rules on the wording for a `null` day.
**Expected:** the built form is accepted, "no capital since —: the account's equity is zero or below.", or another wording is given.
**Why human:** it is product copy, and most such keys will show it: a key with a stored NAV mark always reads `null` (302-CONTEXT D-04, limit 1).

## Notes, not blocking

- In two recorded cases (D-04 limits 2 and 3) the printed day can be earlier than the day the account truly held nothing.
- An MT5 key that loses everything to exactly 0.00 can be in no list at all, so no line prints for it. That is Phase 289's behaviour, outside this phase, and 302-REVIEW.md puts it to the founder.
- The ROADMAP section for Phase 302 still reads `0 plans`.
- The `src/` files in `drift_subjects` were read at `ui_verified_at_sha`. The two components and `aum-breakdown.ts` are not on this branch, so the drift report will list them once the UI half merges. That is expected.

---

_Verifier: Claude (gsd-verifier)_
