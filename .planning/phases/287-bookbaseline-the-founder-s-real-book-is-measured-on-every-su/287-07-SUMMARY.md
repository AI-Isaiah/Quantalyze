---
phase: 287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su
plan: 07
subsystem: records
tags: [baseline, findings, routing, founder-questions, hypotheses, negative-control, diff-scope]

requires:
  - phase: 287
    provides: "287-BASELINE.md Parts 0 to D, 287-BASE03.md Parts 1 to 3, 287-CHECKS.mjs, the sealed 2026-12-20 capture"
provides:
  - "287-FINDINGS.md: 15 findings routed to 289, 291, 292, 293, 294, 295 and 298, the founder questions, the nine hypothesis verdicts, the deferred items, the corrections, and the verbatim check record"
affects: [289, 291, 292, 293, 294, 295, 298]

actuals:
  tokens: "10,152"
  tasks: 2
  commits: 2
plan_head_before: head fd083e18d
plan_head_after: head a1677af7f

key-files:
  created:
    - .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-FINDINGS.md
  modified: []

key-decisions:
  - "F-9 is not raised: 3 broker reports read, 3 zero, 0 nonzero, and no stored source shows a nonzero credit. One question is asked instead: store the MT5 credit field for every MT5 key (Option A, owned by 289 BOOKAUM)"
  - "A hypothesis verdict is for the part the tables can measure, and a part no cell measures is named in Evidence; five of the nine read not measurable"
  - "The causes of id-17's untrustworthy verdict (out_of_window_flow) and of the Bybit mark refusal (uta_wallet_mismatch) have no owner among the v1.25 phases, and are recorded as such for the orchestrator"

requirements-completed: []

duration: about 60 min by the clock, from the first read to the last task commit
completed: 2026-12-20
status: complete
---

# Phase 287 Plan 07: Findings Summary

**Fifteen measured disagreements are routed to the v1.25 phases that own them (7 defect, 3 freshness, 1 unit, 4 limit), F-9 is not raised, one founder question is asked, and all seven checks, the self-test, the negative control and the diff scope are recorded verbatim in 287-FINDINGS.md.**

## Verification

Run from the phase worktree with the capture exported, `--require-capture all`, no `--files`, so the 7b diff scope ran. Exit 0, the seven summary lines (the final run on the finished findings file is pasted under "Final check run" below):

```text
check 1: PASS (cells 1207, files 2)
check 2: PASS (citations 1437, resolved 1437)
check 3: PASS (read-time cells 259)
check 4: PASS (books 6)
check 5: PASS (books 6, moved 0)
check 6: PASS (files 24)
check 7: PASS (files 23, deliverables 11)
```

- `node scripts/verify-plan-anchors.mjs` on the plan: no stale claim. The node gate over the findings file: `findings=15 hypotheses=9 problems=0`, exit 0. The six section headings are present (6).
- Self-test: `self-test: 105/105 arms bite`, exit 0.
- Recorded RED lines count under `### Negative control`: 4. Recorded PASS lines under `### Full run`: 7 plus the 7 of the re-run.
- Every `$` figure and date in the findings was checked against the two tables by a scratch script: every token is present (the only misses were trailing-comma artefacts of the pattern, each present without the comma). The one derived count, "arm 1 on 21 keys", is the number of `arm 1` rows in Part B2.

### Negative control

Verbatim record: 287-FINDINGS.md section `### Negative control`. On a scratch copy of 287-BASELINE.md with four planted defects, checks 1, 2, 4 and 7 turned RED and each named its planted cell or class:

```text
check 1: FAIL (cells 960, files 1), 1 problem(s)
check 2: FAIL (citations 1029, resolved 1029), 1 problem(s)
check 4: FAIL (books 6), 2 problem(s)
check 7: FAIL (files 1, deliverables 1), 1 problem(s)
```

The real 287-BASELINE.md was compared with its byte backup before and after: `cmp` identical, and checks 1, 2, 4 and 7 on the real file are GREEN. No restore was needed.

## Accomplishments

- **Findings, routed.** 15 rows, each citing a table, a row label and a column from 287-BASELINE.md or 287-BASE03.md.
  - 289 BOOKAUM leads FIND-01 to FIND-04, FIND-08, FIND-09, FIND-13 and FIND-14 (key-list balance, the AUM figure, the Bybit stale anchor, the Deribit anchors with no rows, the unstored credit field and the unseen wallets).
  - 294 KEYREMOVAL leads FIND-05 and FIND-07 (revoked Bybit keys still show a key-list balance, and still hold a stale anchor).
  - 292 KEYHOLDINGS leads FIND-06 (the approximate Allocation equity of id-20 and id-22 carries the revoked keys' August rows).
  - 293 BOOKPERF leads FIND-10 and FIND-11 (the glance labels, and the glance printing on an untrustworthy book).
  - 291 FXCONVERT leads FIND-12 (a null roster unit against a stored currency USD).
  - 295 COUNTONCE leads FIND-15 (a plain stamp is undated, so no verdict can say a stamp preceded a second key).
  - 298 BOOKUAT stands beside every finding whose fix must be re-measured on the deployed build.
- **Founder questions.** F-9 not raised, with the aggregate counts. Q1 asks whether to store the MT5 credit field, lists the four keys that read not measurable from stored readings, gives three options and recommends Option A. BASE-01 is met on every venue and unit, so no BASE-01 question is raised.
- **Hypotheses.** H4, H5 and H7 confirmed (each also a finding row), H1 refuted, H2, H3, H6, H8 and H9 not measurable (each names the part no cell measures).
- **Corrections and assumptions.** RESEARCH section 8's MIXEDUNITS is FXCONVERT. No Correction C1 to C9 is contradicted on a code reading; C3, C4, C5 and C6, C9 are sharpened. A1 is not settled (no vendor quote found), A2 and A5 settled, A3 and A4 unverified, A6 settled for the columns read.
- **Residuals.** The OKX account reached through four books is recorded as intended and as no finding, and the repeated stored MT5 readings across books are recorded without a verdict.

## Deviations from Plan

### Interpretations (no rule broken)

**1. [Interpretation] Q1 lists four keys, not two.** The phase agent's expected-findings note named two MT5 keys (id-17-MT5-1 and id-17-MT5-3) as covered by neither a stored reading nor a broker report. The plan and RESEARCH Open Question 1 (d) forbid saying which key a broker report covers, because the complement would reveal the parity set. So Q1 lists the four keys that read `not measurable from stored readings` in BASE03 Part 1 (id-7-MT5-2, id-17-MT5-1, id-17-MT5-3, id-17-MT5-4) and gives broker coverage only as the aggregate (3 reports, 3 zero, 0 nonzero). **Orchestrator:** if the founder wants the narrower list, he reads it in the sealed capture's broker-credit rows; it cannot be written in tracked text.

**2. [Interpretation] FIND-06 has several owners.** The research table routes "a disconnected key's rows still count" to 294 KEYREMOVAL, and ROADMAP Phase 292's success criterion 4 states the same rule (a departed key's rows leave current holdings and exposure). The row names 292 first, then 294, 295 (two unstamped revoked keys in id-22) and 298. **Orchestrator:** confirm 292 as the lead.

**3. [Interpretation] Two causes have no owner phase.** `out_of_window_flow` (the cause of id-17's untrustworthy verdict) and `uta_wallet_mismatch` (the cause of the Bybit mark refusal) appear in no ROADMAP or REQUIREMENTS text, which names "rebuilding" only for P-9 (a missing price or rate). They are recorded under `## Deferred items routed` for the orchestrator to book through `/gsd-phase`. FIND-11 names 293 for the glance printing and 298 for the re-measure, and says the cause has no owner.

**4. [Interpretation] Verdict policy for the hypotheses.** The table's own header says a verdict is for the part the tables can measure. H1 reads refuted because the Bybit part is contradicted, and H3 reads not measurable (no cell records an unpriced day), so it carries no finding row, which keeps the rule "a confirmed hypothesis is also a finding row".

**5. [Addition] A `### Residuals, recorded and not findings` subsection** under `## Findings`, because the phase agent's note asked that the OKX account under four logins be recorded as a residual only, and the plan's section list has no place for it.

**6. [Method] The names scan fired on a venue-name-plus-noun phrase** in two lines of the first draft (FIND-09 and H8), where the venue name and the word for a key stood side by side. The capture's names file was not opened. The two lines were reworded to put the venue after the noun, and the scan then passed. A user key name evidently equals that two-word phrase, so a later plan should avoid the same adjacency, and this SUMMARY avoids it too.

**7. [Interpretation] The pasted full run is the one taken after the Task 1 commit,** before the checks section existed. A second block in the same section holds the seven summary lines of the re-run on the finished file, taken before its commit, as the plan asks. Check 7's 7b lists lack this SUMMARY, which is added by its own commit.

### Corrections to earlier plan text

- 287-04-SUMMARY discrepancy 3 says the id-17 Bybit key list is "the USDT coin figure only". The cells do not bear it out: the key list reads $29,551 and the stored USDT coin value is $27,596 (FIND-03). Recorded in the findings' corrections, and the 04 SUMMARY is not edited.

### Auto-fixed issues

None.

## Not done, stated plainly

- No `gsd_run` state handler was run. STATE.md, ROADMAP.md, REQUIREMENTS.md and state.json are untouched, and BASE-01, BASE-02 and BASE-03 are not marked complete (the orchestrator owns it).
- No entry was appended to the broken-windows ledger, because the phase constraint forbids a change outside the phase directory.
- The planning-hygiene lint (`scripts/check-planning-hygiene.ts`) was not run, because `node_modules` is absent in this worktree.
- No PROD read, no browser, no venue fetch, and no supabase or psql command was run. The capture's names file was not opened, and no per-key broker verdict was read or written.

## Auth gates

None.

## Known Stubs

None. Every finding row cites table cells and every hypothesis row names its evidence.

## Threat Flags

None. Tracked text carries labels and cited stored values only. The findings add no census-class value of a single MT5 key, no broker coverage per key, and no parity account name; check 7 found no leak class.

## Commits

- head 12cddccc9: Task 1, 287-FINDINGS.md findings, founder questions, hypotheses, deferred items and corrections
- head a1677af7f: Task 2, the checks section: full run, negative control, diff scope, readings are records

## Final check run

`node 287-CHECKS.mjs --require-capture all`, no `--files`, run after this SUMMARY was written and before its commit (so its 7b lists do not yet hold this file). Exit 0. The REVIEW digit-run lines and the 7b path lists are omitted here:

```text
check 1: PASS (cells 1207, files 2)
check 2: PASS (citations 1437, resolved 1437)
check 3: PASS (read-time cells 259)
check 4: PASS (books 6)
check 5: PASS (books 6, moved 0)
check 6: PASS (files 24)
check 7: PASS (files 24, deliverables 12)
  - 7b paths changed by non-release commits since the merge base: 24
  - 7b paths changed by 287 plan commits: 12
```

## Self-Check: PASSED

- FOUND: `287-FINDINGS.md` and this SUMMARY in the phase directory
- FOUND as ancestors of HEAD: head 12cddccc9, head a1677af7f
- 287-FINDINGS.md holds 15 FIND rows, 9 hypothesis rows and the six required section headings
- No file was deleted by either task commit
