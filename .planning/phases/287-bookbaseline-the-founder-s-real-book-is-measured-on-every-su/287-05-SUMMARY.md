---
phase: 287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su
plan: 05
subsystem: records
tags: [baseline, reconciliation-table, per-book, per-surface, allocation-equity, glance, factsheet, risk, holdings, citation-grammar]

requires:
  - phase: 287
    provides: "287-BASELINE.md Parts 0, A, B1 and B2 (plan 04), the sealed 2026-12-20 capture, 287-CHECKS.mjs and the capture protocol"
provides:
  - "287-BASELINE.md Part C: six per-book rows, one per equity_curve row"
  - "287-BASELINE.md Part D: the screen book (id-17) per surface, 33 rows, bracketed by the capture witnesses"
  - "Two phase-agent method corrections applied to Part B2 and to 287-BASE03.md Part 3, as their own commit"
affects: [287-06, 287-07, 289, 291, 292, 293, 294, 295, 298]

actuals:
  tokens: "24,075"
  tasks: 2
  commits: 3
plan_head_before: head 36d073210
plan_head_after: head f77f15a0d

key-files:
  created: []
  modified:
    - .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-BASELINE.md
    - .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-BASE03.md

key-decisions:
  - "Part B2 Counted in curve now needs a key_inputs row computed on the capture day; the revoked, disconnected id-20-BYBIT-1 and id-22-BYBIT-1 read no, so every book's counted anchors sum to its curve last point"
  - "A book-and-venue row with no live key reads not applicable (no live key on this venue) in BASE03 Part 3, with the 0 of n keys stamped, all disconnected fact beside it"
  - "The glance span is reported as the stored calendar span of the contributing keys' returns plus the 730-day read window, because per-key counts do not give a union observation count"

requirements-completed: []

duration: about 15 min by the clock, from writing the commit ledger to the last task commit (the reads before it are not counted)
completed: 2026-12-20
status: complete
---

# Phase 287 Plan 05: Parts C and D Summary

**All six books have a cited, arithmetic-checkable Part C row, and the screen book id-17 has a cited Part D row for every surface it showed. Under the corrected counting rule each book's counted anchors sum to its curve last point to the dollar (difference $0, circular), and the screen book's Allocation equity of $270,107 sits $656,327 under its curve's last point of $926,434.**

## Verification

Run from the phase worktree with the capture exported, no `--files` (so the 7b diff scope ran and this SUMMARY was a check 7 deliverable), checks 1 to 7, unpiped, exit 0. The REVIEW digit-run lines and the 7b path lists are omitted:

```text
check 1: PASS (cells 1207, files 2)
check 2: PASS (citations 1437, resolved 1437)
check 3: PASS (read-time cells 259)
check 4: PASS (books 6)
check 5: PASS (books 6, moved 0)
check 6: PASS (files 24)
check 7: PASS (files 21, deliverables 9)
```

The final run, taken after this SUMMARY was written, is pasted under "Final check run" below.

Plan commands:
- `node scripts/verify-plan-anchors.mjs` on the plan: 12 claims checked, no stale claim, exit 0.
- Part C row count against the curve rows: `C=6 curve=6`.
- Part D key-list rows against the screen book's roster keys: `D=8 screen-keys=8`.
- The six named surface rows (the plan's grep): 6, so `>=6` holds.

Negative controls, each on a scratch copy of the finished table, each turned the named check RED and nothing else:

| Mutation | Check that fired |
|---|---|
| id-17 sum of counted anchors changed by $66 | check 4, `sigma-off` and `diff-off` |
| id-7 `Counted keys` changed from 6 to 7 | check 4, `count-mismatch` |
| the stale-key id-20-BYBIT-1 cell flipped back to `yes` | check 4, `count-mismatch` and `sigma-off` |
| id-17 curve last point changed by $1 | check 2, `value-mismatch` |
| `glance-ytd` Source read time stripped of the per-request text | check 3, `per-request-undated` |
| a single key's returns `max_updated_at` citation swapped for its `max_date` | check 7, `name-binding` |

## Accomplishments

- **Phase-agent corrections first, as their own commit (head d52587f27).** See Deviations.
- **Part C.** One row per `equity_curve` row, with `computed_at` (all six on the capture day, 01:41Z to 02:00Z), the trust verdict from the fresh tokens with the `_BLOCKING_REASONS` members named, the curve last point and its day, counted keys against `n_keys`, the circular sum and difference, and the Allocation equity (exact from the screen for id-17, `screen not read` plus an approximate raw-row sum for the other five), with the skipped rules named and counted. Part C also carries a paragraph under its table that decomposes the screen book's headline gap from cited rows.
- **Part D.** Key-list rows for all eight screen-book keys, then Overview (state, missing-data text, the five glance cells, the stamp, equity provenance, and the four factsheet cells, all unrendered), Risk (state and the needs-history line, no tiles), and Holdings (equity header, rows, notes, the five exposure KPIs, the net caption and the exposure stamp). The bracket sentence sits under the table.

### Part C per book

All figures are from the sealed capture. Σ is the sum of the counted anchors, circular by construction. Allocation equity outside the screen book is approximate and the screen was not read.

| Book | Counted keys | n_keys | Curve last point | Σ anchors, counted | Curve minus Σ | Allocation equity |
|---|---|---|---|---|---|---|
| id-4 | 1 | 1 | $93,143 | $93,143 | $0 | screen not read; approx $93,405 |
| id-7 | 6 | 7 | $757,767 | $757,767 | $0 | screen not read; approx $369,501 |
| id-17 | 8 | 8 | $926,434 | $926,434 | $0 | screen $270,107; approx $270,089 |
| id-20 | 1 | 1 | $93,192 | $93,192 | $0 | screen not read; approx $341,506 |
| id-22 | 1 | 1 | $93,171 | $93,171 | $0 | screen not read; approx $604,744 |
| id-23 | 5 | 6 | $646,017 | $646,017 | $0 | screen not read; approx $9,807 |

Trust verdicts: id-17 is the only untrustworthy book (`out_of_window_flow`, the one `_BLOCKING_REASONS` member present, beside `stale_mark_carry` and `window_truncated`, which are not members). id-7 and id-23 read `classified_rotation, window_truncated`, neither a member (the set holds `UNCLASSIFIED_ROTATION`), so both are trustworthy. id-4, id-20 and id-22 carry no degrade reason.

Counted keys against `n_keys`: id-7 and id-23 differ by one, and the cell says the compose counts the exited no-capital key with a null anchor, so it adds nothing to the sum (not a double count). id-20 and id-22 now agree.

Count-only approximation notes: could_supersede is true on 1 key each in id-7, id-17 and id-23, and 0 elsewhere. No book has a key sharing a login identity or a share marker (0 in every book).

### The screen book's headline gap

The curve's last point for id-17 is $926,434 against the screen's Allocation equity of $270,107, a gap of $656,327. It is the sum of two parts, both read from Part B1 and B2 rows:

- the three Deribit anchors, $636,583, against a screen with no Deribit rows (`deribit_rows` is 0; two of the three keys hold no stored rows and the third holds two derivative rows dated 2026-10-30);
- the Bybit key's anchor of $167,671 minus its holdings contribution of $147,927, which is $19,744, where the anchor is an older stored mark read 2026-11-30 (arm 2) and the contribution is the 2026-12-20 holdings read.

The four MT5 keys agree to the dollar between anchor and holdings contribution. The screen figure sits $18 above the raw-row approximation of $270,089, and the one key with `could_supersede` true (the one on the Deribit venue) holds -$18 with `step2_applies` true, consistent with that key being left out of the screen figure (the Holdings tab's 46 rows are the 48 stored rows less that key's 2).

### Part D, the top surface findings

1. **The Overview is `rebuilding` for id-17.** `is_trustworthy` is false because `out_of_window_flow` is a member of `_BLOCKING_REASONS`. The curve, factsheet and risk widgets are all hidden (no `equity-provenance`, no factsheet range or KPIs, no warm-up note, no `data-widget-id` tile; the `#risk` section prints the needs-history line), while the glance and Holdings still print.
2. **Headline gap.** $926,434 curve against $270,107 screen, $656,327, entirely Deribit anchors with no Deribit rows on the screen ($636,583) plus the Bybit anchor above its holdings ($19,744).
3. **The glance labels do not describe the span.** YTD TWR -85.02%, Sharpe -0.43 and Max DD -92.77% (labelled "12m") are blended over the stored daily returns of all 8 keys, 2023-06-28 to 2026-12-19, 1,271 calendar days, read through a 730-day window, with no year-to-date or 12-month slice. The Sharpe gate state is `full` (over 365 days). The figures print although the book itself is untrustworthy.
4. **The key list repeats stored values that disagree with the stored readings.** The screen shows $27,700 and $134,603 for two MT5 keys whose stored equity is $14,282 and $84,652, and shows `Balance —` on 3 Deribit keys and 1 MT5 key (the MT5 one has no writer). The Bybit key shows $29,551 against a holdings contribution of $147,927 and an anchor of $167,671.
5. **Holdings reconcile to the screen except the superseded key.** 48 stored rows, 46 on screen (positions 46, spot 6 and open 40 with dust, 9 behind the dust toggle). The exposure stamp reads a single day, `as of Dec 20, 2026`, where the left-out key's last asof is 2026-10-30. Exposure KPIs are screen-only (gross $323,938, net $212,977, long $268,457, short $55,480, cash $27,596): the stored notional is not in the capture, so they read `not measurable from stored readings`. Cash equals the stored Bybit USDT coin value, and long minus short equals net.

## Tracer row re-derived

The tracer's `Key list · id-17-MT5-2` row was re-derived with a separate transform (a node script over the sealed files, scratch only) and compared with the row Plan 03 wrote, cell by cell. **No cell differs.** The tracer's row is kept as written, once, in its place among the eight key-list rows.

## Deviations from Plan

### Phase-agent method corrections (applied first, head d52587f27)

**1. [Method correction] Part B2 `Counted in curve` needs a same-day `key_inputs` row.**
- **Reason:** Plan 04's rule (anchor non-null and on none of the three exclusion lists) was wrong on real data for a key whose `key_inputs` row is stale. id-20-BYBIT-1 and id-22-BYBIT-1 are revoked and disconnected and their `key_inputs` rows are dated 2026-07-20 with anchors of about $293k, yet each book's curve last point equals its OKX key's anchor alone and `n_keys` is 1.
- **Corrected rule:** `yes` only when the anchor is non-null, the key is on none of the three lists, and its `key_inputs` `computed_at` is on the capture day. Otherwise `no`, with the reason as a `[d:...]`. The two keys read `no (key_inputs from 2026-07-20, not in this compose)`, citing the anchors `computed_at` and the roster's `disconnected_at`. A key on `no_capital_exited_keys` stays `no`.
- **Effect:** the counts are now 1, 6, 8, 1, 1 and 5 for id-4, id-7, id-17, id-20, id-22 and id-23, against `n_keys` of 1, 7, 8, 1, 1 and 6. Every book's counted sum equals its curve last point. All 22 remaining `yes` cells, the tracer's included, now cite the anchors `computed_at` and the capture day.
- **Part C wording:** where the yes count differs from `n_keys` (id-7, id-23), `Counted keys` says the compose counts the exited no-capital key with a null anchor, so it adds nothing to the sum, and is not a double count. This replaces the plan's sentence that a shared account counts once.

**2. [Method correction] BASE03 Part 3 rows with no live key read `not applicable (no live key on this venue)`.**
- **Reason:** with no live key there is nothing to test the stamping rule on. The three rows with zero live keys are id-7-BYBIT, id-20-BYBIT and id-22-BYBIT. id-22-BYBIT had read `consistent with`; the other two had read `not applicable (one key on this venue)`.
- **Effect:** each keeps its `[d:compare ...]` inputs and states `0 of n keys stamped, all disconnected` beside the verdict. No other row has zero live keys. The verdict mix is now 4 `not applicable (one key on this venue)`, 3 `not applicable (no live key on this venue)` and 7 `consistent with`, of 14 rows.
- **Superseded text, left as history:** 287-04-SUMMARY (its discrepancy 4, on the counting rule) and 287-06-SUMMARY (its verdict counts and its deviation 5) describe the earlier rules and are not edited.
- **Limit:** `not applicable (no live key on this venue)` is a verdict phrase, not one of the ten closed non-values, so the protocol list is unchanged. The verdict cells carry a `[d:compare ...]` over cited inputs, which is what check 1 requires.

### Interpretations (no rule broken)

**3. [Interpretation] The glance span is a stored calendar span.** The per-key `returns` rows give a minimum day, a maximum day and a row count, not the union of days, so the table states the first day, last day and calendar-day span of the 8 contributing keys, and does not state a union observation count. The glance reads only a 730-day window of per-key returns (RESEARCH section 2d), so the cell also says the blend begins no earlier than 2024-12-20 and does not assert the blended first day. The aggregate rests on 8 keys, so `withheld (single key, name-binding rule)` did not apply. Residual for the orchestrator: the union's first day equals the earliest single key's `min_date`; that key is not an MT5 key, and the last day is shared by several keys.

**4. [Interpretation] Rows that are computed per request but not named by check 3.** The Overview state, missing-data text and the Risk rows also read `no stored computed_at (computed per request)` beside the equity curve's cited `computed_at`, because the app derives them per request from the stored row. `Overview · equity-provenance` is dated by the curve's `computed_at` alone, since the screen shows it only as a relative time (C3).

**5. [Interpretation] The unrendered Overview cells read `null`.** `equity-provenance`, `factsheet-range`, `factsheet-kpis`, `factsheet-computed-term` and `overview-factsheet-warmup` were not rendered, so each cites the capture's `null`. The `glance-stamp` text keeps the capture's own parenthetical, because check 2 compares the whole stored string.

**6. [Interpretation] Exposure cells with no stored counterpart.** The stored notional is not in the capture, so gross, net, long, short, the caption and the notes read `not measurable from stored readings`, each with the on-screen identity that does hold (long plus short against gross, long minus short against net). Cash is bound to the stored Bybit USDT coin reading.

**7. [Interpretation] The bracket rests on a digest.** The bracket sentence under Part D says so: bind-after is a byte copy of bind-before under the capture's one amendment, so the equal witnesses rest on a digest and not on two independent row sets, as the manifest already states.

### Auto-fixed issues

None.

## Not done, stated plainly

- No `gsd_run` state handler was run; STATE.md, ROADMAP.md and state.json are untouched, and BASE-02 is not marked complete (the orchestrator owns it).
- No entry was appended to the broken-windows ledger, because the phase constraint forbids a change outside the phase directory.
- `[d:...]` cells are not resolved by check 2; their inputs are the cited fields. Equal-valued citations were kept in separate cells where the table allows it (check 2 compares a citation against every number token of its cell). Inside Part D's per-surface cells a few equal values can still share a cell, so a mismatch in one of them could be masked by its twin.
- No broker verdict, MT5 login, account symbol or user key name was read or written; the capture's names file was not opened.

## Auth gates

None.

## Known Stubs

None. Every Part C and Part D cell holds a cited value or one of the closed non-values.

## Threat Flags

None. Tracked text carries labels and cited stored values only. The glance span is an aggregate over 8 keys, and check 7 found no leak class and no single-key census-class citation.

## Commits

- head d52587f27: the two phase-agent method corrections (Part B2 `Counted in curve`, BASE03 Part 3 zero-live-key verdicts)
- head ea0df3b5c: Task 1, Part C
- head f77f15a0d: Task 2, Part D

## Final check run

`node 287-CHECKS.mjs --require-capture 1 2 3 4 5 6 7`, no `--files`, run after this SUMMARY was written. Exit 0, taken before this SUMMARY's own commit (which adds one path to each 7b list):

```text
check 1: PASS (cells 1207, files 2)
check 2: PASS (citations 1437, resolved 1437)
check 3: PASS (read-time cells 259)
check 4: PASS (books 6)
check 5: PASS (books 6, moved 0)
check 6: PASS (files 24)
check 7: PASS (files 22, deliverables 10)
  - 7b paths changed by non-release commits since the merge base: 22
  - 7b paths changed by 287 plan commits: 10
```

## Self-Check: PASSED

- FOUND: `287-BASELINE.md`, `287-BASE03.md` and this SUMMARY in the phase directory
- FOUND as ancestors of HEAD: head d52587f27, head ea0df3b5c, head f77f15a0d
- Part C holds 6 rows (the curve's 6); Part D holds 8 key-list rows (the screen book's 8) and the six named surface rows
- No file was deleted by any of the three commits
