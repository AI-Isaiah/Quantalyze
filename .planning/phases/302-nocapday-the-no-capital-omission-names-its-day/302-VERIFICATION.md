---
phase: 302-nocapday-the-no-capital-omission-names-its-day
verified: 2026-12-22T23:47:00Z
status: gaps_found
score: 2/4 roadmap success criteria verified (criterion 4 partial, criterion 2 not yet due)
scope: plan 01 (PR-A, backend half)
plan_01: not passed, one test-proof gap; its behaviour (criteria 1 and 3) is verified
verified_at_sha: 3d2774f63aed5a7cc3745de3dd0db53441667bca
drift_subjects:
  - analytics-service/services/job_worker.py
  - analytics-service/services/allocator_equity_compose.py
  - analytics-service/services/allocator_equity_derive.py
  - analytics-service/services/broker_dailies.py
  - analytics-service/tests/test_derive_allocator_equity_job.py
  - analytics-service/tests/test_allocator_equity_terminals.py
behavior_unverified: 0
overrides_applied: 0
gaps:
  - truth: "SC-4 (PROOF-01): every gate this phase relies on goes RED on a neutered copy, with its named arm first"
    status: partial
    reason: "Recorded neuter N9 no longer bites at HEAD. It was run before the review round 1 fix. That fix added the later-P&L clause, which now answers None for [never_any_capital] inside the loop, so the arm never reaches the final `return None` it was recorded as proving. With `return min(pnl)` in its place both test files pass. The code is right; nothing pins it."
    artifacts:
      - path: "analytics-service/tests/test_derive_allocator_equity_job.py"
        issue: "[never_any_capital] books a P&L of -500.0 on day 1, so it exits through the later-P&L clause"
      - path: ".planning/phases/302-nocapday-the-no-capital-omission-names-its-day/302-01-SUMMARY.md"
        issue: "the N9 row records a RED that HEAD does not reproduce"
    missing:
      - "An arm whose stored days are all flat and never funded: return_days [], realized_terminal_usd 0.0, dropped_day_pnl None, flows [], composed_flows [], composed_day_pnl 0.0 on days 1 to 4, expecting day None"
      - "N9 re-run on the final code, and its edit, RED line and GREEN line recorded in the SUMMARY"
not_yet_due:
  - truth: "SC-2: My allocation prints 288's no-capital line with the day, and S3_AWAITING_RULING.omission is empty"
    addressed_in: "Phase 302 plan 02 (PR-B, stacked on held PR #1564)"
    evidence: "302-CONTEXT D-01. Not built, and not a gap of plan 01."
---

# Phase 302: NOCAPDAY Verification Report (plan 01, PR-A)

**Phase goal:** a `nonpositive` key omission says which day the account's capital ended, so My allocation can print 288's no-capital line for it.
**Verified at:** `3d2774f63aed5a7cc3745de3dd0db53441667bca`
**Status:** gaps_found. The phase is open in any case, because criterion 2 is plan 02.
**Plan 01:** criteria 1 and 3 hold. Criterion 4 does not hold yet for one clause, so plan 01 is not passed until one test arm is added and N9 is re-recorded. No production code needs to change.
**Re-verification:** No, initial verification.

## Observable truths

| # | Criterion | Status | Evidence |
|---|---|---|---|
| 1 | Every `nonpositive` entry carries the day, or not known; never invented, never the run day | VERIFIED | Trace below, the oracle, and the job tests |
| 2 | My allocation prints the line | NOT YET DUE | Plan 02 |
| 3 | Nothing else in the compose moves | VERIFIED | Diff read, recorded comparison re-checked, second comparison run |
| 4 | PROOF-01: every gate goes RED when neutered | PARTIAL (gap) | 18 recorded neuters: 15 re-run here bite at HEAD, 2 (N13, N14) were recorded on the byte-identical file, N9 does not bite |

## Criterion 1: the day, traced

1. **Stored row.** `read_realized_terminal` and `read_writer_basis` (`allocator_equity_derive.py`) read the terminal day and amount and the per-day flows and P&L from the `key_inputs` payload. They refuse a bad date, a repeated day, a non-number and a non-finite amount.
2. **Job.** In the `key_inputs` loop of `run_derive_allocator_equity_job`, `_no_capital_since` is called only when the key's stored token is `nonpositive`. That is before the stitch and before the no-capital rule edits any input. A `None` is not stored in the map.
3. **Helper.** `_no_capital_since` has one non-null `return`, `return day`, and `day` iterates over the stored P&L days. It takes no clock, `anchor_asof` or run day. The last return day enters only through `later_days`, which can only blank the answer.
4. **Compose.** `compose_allocator_equity` copies `no_capital_since_by_key.get(k)` onto `nonpositive` entries, so an unproven day is `None`. The map has one writer and one reader. The one production call site serves both the first and the reverted compose.

**Oracle.** 300,000 random stored rows were checked against a separate forward roll of the levels, not the helper's backward loop. There was no disagreement (25,397 named a day, 274,603 read `None`), and every named day was a stored P&L day. It includes accounts that never held capital, so the N9 clause is correct today even though no repo test pins it.

**Recorded limits, not gaps (302-CONTEXT D-04).**
- A key with a stored NAV mark always reads `null`, so few keys will show a day until the per-key derive stores one.
- An unmarked key that had a position open when its balance reached zero, and booked nothing since, reads the day the balance reached zero.
- A deposit and equal withdrawal on one later day leave the earlier day in place.

In the last two the day comes from the stored row, not from a stand-in, but it can be earlier than the day the account truly held nothing. The founder should know that when plan 02 prints it as "no capital since".

## Criterion 3: nothing else moves

- **Diff.** `git diff origin/main..HEAD -- analytics-service` touches two service files and two test files. `main` has not changed `analytics-service` since the merge base. The service change is one new constant, one new pure function, one map, one keyword and one conditional field, plus docstrings and comments. No existing expression changes, and no log line is added.
- **`compare.sh` is sound.**
  - It runs the merge base's tests over both versions of the code.
  - Its plugin wraps the real compose before the tests import it.
  - It drops only `composed_at`, and checks that the test ids and the number of calls match.
  - The files it saved as "new" are byte-identical to HEAD, and the worktree was restored.
- **Re-checked from its two JSON files:** 529 payload pairs, 13 `nonpositive` entries, 0 differences once `day` is set aside, no `day` on any old entry or other reason. 508 of the payloads carry terminals.
- **One weakness, closed here.** All 13 days in that comparison are `None`, so it never exercised a named day. This branch's two test files were therefore run over both versions: 216 payload pairs, 8 with a named day, 0 differences with `day` set aside. Two tests stop early on the old code and are only partly paired.
- **Readers.** Nothing in `src` or `supabase` on `main` reads `key_omissions`.

## Criterion 4: neuters reproduced

Run on a copy exported from HEAD, each restored from a byte backup with `cmp` silent. In the worktree both files are green: `282 passed, 3 warnings in 6.41s`. In the copy, `test_working_holder_status_set_matches_ts_and_sql` always fails, because it reads repo files outside `analytics-service`; it is left out of the counts below.

| Neuter | Result at HEAD |
|---|---|
| N10, the terminal day or a clock stands in for unknown | RED, 13 arms, `[no_terminal]` first |
| N15, drop the later-P&L clause | RED, `[position_still_open_after_the_balance_was_gone]`, `[funded_again_and_lost_within_one_day]` |
| N1 to N8 (with N4a, N4b, N4c), N11, N12 | RED, each on its recorded arm |
| **N9, the final `return None` to `return min(pnl)`** | **not RED: every arm passes** |
| N9 with the flat, never-funded arm added | RED on that arm; the same arm is green on HEAD |
| This branch's tests on the merge base's services | RED, 25 arms |

N8 and N9 were re-applied by hand, because the round 1 fix changed the lines their recorded edits match.

## Artifacts, links and requirement

| Item | Status |
|---|---|
| `_no_capital_since` and the map in `job_worker.py` | Exists, substantive, wired |
| `no_capital_since_by_key` in `allocator_equity_compose.py` | Exists, substantive, wired |
| Job to compose, first and reverted compose | Wired; `test_a_reverted_no_capital_candidate_is_named_with_its_day` passes |
| PROOF-01 | Partial, see the gap |

No debt marker (`TBD`, `FIXME`, `XXX`), stub or placeholder in the added lines. No human check is needed for plan 01. mypy and the full suite were not run here; CI covers them.

## Notes, not blocking

- The SUMMARY's N1 to N12 table was recorded before the round 1 fix, and only N7 was re-run after it. That is how the N9 regression went unseen.
- The ROADMAP section for Phase 302 still reads `0 plans`.

---

_Verifier: Claude (gsd-verifier)_

## After this report (orchestrator, 2026-12-23)

The criterion 4 gap is closed: the arm `[never_funded]` was added and N9 goes red on it again (302-01-SUMMARY.md, "After verification"). The production code did not change. Criterion 2 is still open (plan 02), so the status above stands until the phase is verified as a whole.
