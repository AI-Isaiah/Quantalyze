---
phase: 287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su
plan: 04
subsystem: records
tags: [baseline, reconciliation-table, roster, key-list, holdings, anchors, citation-grammar]

requires:
  - phase: 287
    provides: "287-CAPTURE-PROTOCOL.md, 287-CHECKS.mjs, the sealed 2026-12-20 capture and the tracer rows (plans 01 to 03)"
provides:
  - "287-BASELINE.md Parts 0, A, B1 and B2 for all 30 keys of the 6 books, 778 table cells and 822 citations"
  - "The BASE-01 verdict on the keys the PROD books already hold"
affects: [287-05, 287-06, 287-07, 289, 291, 292, 293, 294, 295, 298]

actuals:
  tokens: "16,779"
  tasks: 2
  commits: 3
plan_head_before: head 0f93272e1
plan_head_after: head 78b22e033

key-files:
  created: []
  modified:
    - .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-BASELINE.md

key-decisions:
  - "Plan 04's own cell text decides where it differs from the tracer (State, Scope, Holdings read time, Anchor basis, Counted in curve); no cited value differed"
  - "The plan's Counted in curve rule is applied as written, and its disagreement with each book's n_keys is reported for the orchestrator instead of being patched into the rule"
  - "Part 0 names the capture night's timed-out derive job from next_attempt_at, marked ASSUMED, because error_kind is null on every row"

requirements-completed: []

duration: about 6 min by the clock, from the creation of the scratch directory (the initial reads before it are not counted)
completed: 2026-12-20
status: complete
---

# Phase 287 Plan 04: Parts 0, A, B1 and B2 Summary

**Every key of every book (30 keys, 6 books) has one cited row in each of Parts A, B1 and B2, the capture night is recorded in Part 0, and BASE-01 is judged on the keys already held: OKX, Bybit, MT5 USD and MT5 BTC are all met, with no EUR account and no Binance key anywhere on PROD.**

## Verification

Run from the phase worktree with the capture exported, `--require-capture --files` on `287-BASELINE.md`, checks 1, 2, 3 and 7, unpiped, exit 0:

```text
check 1: PASS (cells 778, files 1)
check 2: PASS (citations 822, resolved 822)
check 3: PASS (read-time cells 182)
check 7: PASS (files 1, deliverables 1)
```

The final run on the finished table, including this SUMMARY as a deliverable and the 7b diff scope, is pasted under "Final check run" below.

Row counts against the roster of 30: Part A 30, Part B1 30, Part B2 30. `node scripts/verify-plan-anchors.mjs` on the plan: 2 claims checked, no stale claim, exit 0.

Negative controls on scratch copies of the finished table, each turned the named check RED and nothing else:

| Mutation | Check that fired |
|---|---|
| one USD figure of a key-list cell changed by $1 | check 2, `value-mismatch` on that column |
| a `Key-list balance read time` cell replaced by a day | check 3, `balance-not-dated` |
| a citation swapped for the open-P&L-zero count of one MT5 key | check 7, `name-binding` |

## Accomplishments

- **Part 0.** The window, marker answer verbatim, origin/main head, the v1.25 fix merges (none), the screen book (id-17, confirmed), moved books (none), retakes (0), amendments (1), the drain gate (0 jobs open) and one row per retried job (9 rows, j1 to j9). All nine jobs ended `done` on a second attempt, so each reads `retry landed`. The derive job that timed out is named under the job table as `id-7-MT5-3` (j4), marked `[ASSUMED: ...]`, because it is the only one of the six second-attempt derive rows whose `next_attempt_at` falls before the 01:05Z reading CONTEXT records, and `error_kind` is null on every row. Its retry landed, as did the other five derive retries.
- **Part A.** The roster table (30 rows), the venue and unit summary against the PROD-wide census (the roster counts equal the census counts on every venue slot: `keys held`, `live keys` and `books`), and the verdict table:
  - OKX met (5 live keys), Bybit met (1 live key), MT5 USD met (8), MT5 BTC met (2).
  - EUR account: none, 0 of 30 PROD keys. Binance key: none, 0 of 30. Deribit recorded and out of scope per P-13 (9 held, 8 live).
  - Several strategies: the screen book holds 8 live keys, 7 of them backing a strategy; the largest live count in any book is 8, held by id-7 and id-17.
  - Newest key created: id-17-MT5-4 on 2026-11-19, 31 days before the capture day, so no key was added for this phase.
  - The two prose sentences, `Judged by P-2` and `Left unexercised`, sit under it.
- **Part B1 and B2.** Key-list balance, holdings contribution, the venue's last reading as stored, the latest mark, the anchor with its basis arm, curve membership and agreement, each bound to its read-time column. Anchor basis by key: arm 1 for 21 keys, arm 2 for 1 (id-17-BYBIT-1), arm 3 for 2 (id-20-BYBIT-1, id-22-BYBIT-1), null for 6 (1 dust, 2 non-positive, 3 with no `key_inputs` row). All 21 arm-1 mark days equal their book's label day, and no row is unclassified.

## Tracer rows re-derived

The tracer key (id-17-MT5-2) was re-derived with a separate transform (a node script over the sealed files, scratch only, where Plan 03 used jq) and compared cell by cell with the rows Plan 03 wrote. **No cited value differs: every citation the two versions share resolves to the same value.** Six cells differ in composition only (the one citation not carried over is Plan 03's `history_inclusion`, which read null), and each difference is the plan's own text:

| Part and cell | Difference | Authority |
|---|---|---|
| A, State | adds `disconnected_at` and its citation | Plan 04 Task 1: State holds `is_active`, `sync_status` and `disconnected_at` |
| A, Scope | `in scope (P-13)` over the venue replaces a citation of `history_inclusion` (which read null) | Plan 04 Task 1: Scope is the P-13 verdict |
| B1, Holdings read time | gains `latest_asof` | Plan 04 Task 2: `newest_updated_at` plus `latest_asof` |
| B1, Holdings rows | loses `latest_asof` (moved to the cell above) | same |
| B2, Anchor basis | the map gains the anchors `computed_at` | Plan 04 Task 2: map over `anchor_asof`, the `nav_mark_*` fields and `computed_at` |
| B2, Counted in curve | reads `yes, derived from key_inputs` | Plan 04 Task 2: write "derived from key_inputs" in the cell |

The Part D tracer row is Plan 05's and was left as Plan 03 wrote it.

## Headline discrepancies recorded (key list, holdings, venue reading, anchor)

1. **The key-list balance disagrees with the stored MT5 equity on all six MT5 USD keys that carry one.** It is far above the equity: $61,234 against $23,086 (id-7-MT5-2), $250,000 against $0 (id-7-MT5-3), $27,700 against $14,282 (id-17-MT5-1), $134,603 against $84,652 (id-17-MT5-3), $141,101 against $4,817 (id-23-MT5-1), $101,544 against $4,847 (id-23-MT5-3). The screen book's key list shows exactly the stored value, so the screen repeats the stored figure. The two BTC keys agree across key list, holdings, mark and anchor at $160. Two USD keys (id-7-MT5-1, id-17-MT5-4) and the null-unit key id-23-MT5-2 carry no key-list value.
2. **Four revoked, disconnected Bybit keys in three books show the same $234,407 key-list balance** (id-7-BYBIT-1, id-20-BYBIT-1, id-22-BYBIT-1, id-22-BYBIT-2), all disconnected on 2026-11-14, with holdings frozen in August 2026. Only id-17-BYBIT-1 is live, so Bybit is met on one key.
3. **id-17-BYBIT-1: key list $29,551, holdings $147,927, anchor $167,671.** The key list is the USDT coin figure only, the holdings add BTC and derivative P&L, and the anchor is an older stored mark dated 2026-11-30 (arm 2, mark refused with `uta_wallet_mismatch`). Its book is `is_trustworthy` false, with `stale_mark_carry` among its degrade reasons.
4. **Counted in curve against each book's `n_keys`**, by the plan's rule (anchor non-null and in none of the three lists): id-4 1 against 1, id-7 6 against 7, id-17 8 against 8, id-20 2 against 1, id-22 2 against 1, id-23 5 against 6. The undercounts (id-7, id-23) are the books whose `no_capital_exited_keys` list holds one key, which the compose still counts as anchored. The overcounts (id-20, id-22) are the revoked Bybit keys that still carry a 2026-07-20 `key_inputs` row with a non-null anchor (arm 3, `anchor_asof` equal to `computed_at`): the rule says yes and the compose does not count them. **Plan 05's Part C pins `Counted keys` and the Σ anchors to these yes rows, so the orchestrator should decide whether the rule stays as written.**
5. **One OKX account appears in four books** (the four OKX keys of id-4, id-7, id-20 and id-22, the dust key id-7-OKX-1 aside): the stored per-coin reading is the same BTC amount on each, and the anchors differ only by the time each mark was taken, from $93,143 to $93,284. Likewise equal stored MT5 equity and balance recur across books (the two BTC keys; two USD keys at $23,086 and $20,323; two at $4,817). These are the shared-account cases the protocol names as a residual.
6. **Dust and non-positive anchors:** id-7-OKX-1 (null, `dust`), id-7-MT5-3 and id-23-MT5-2 (null, `nonpositive`, both on the exit list), plus three keys with no `key_inputs` row at all (id-7-BYBIT-1, id-22-BYBIT-2, id-23-DERIBIT-3).
7. **Deribit** (out of scope, recorded only): the holdings carry two derivative rows from 2026-10-30 netting about -$18 on three keys, while the marks read $220, $390 and $635,969 and 2026-12-20 anchors equal those marks (arm 1, circular).

## Name-binding residual (protocol section 4)

- MT5 key rows whose `Mark read time` is on or before the v1.18 census's last mark day: **0**.
- MT5 key rows whose `Mark read time` is null (no stored mark): **2**.

## Deviations from Plan

### Interpretations (no rule broken)

**1. [Interpretation] The timed-out derive job is named by inference.** The capture does not say which row hit the handler timeout, since `error_kind` is null on all nine. The cell names the one derive row due before the 01:05Z reading and marks it `[ASSUMED: ...]`; the retry-landed answer holds for all six derive rows whichever one it was.

**2. [Interpretation] Phrasings the plan left open.**
- A key with a null anchor reads `no anchor, nothing to compare` in Agreement, and a key with no `key_inputs` row reads `null: no key_inputs row` in Anchor basis.
- For arm 3 with no stored mark, Agreement is the anchor minus the stored per-coin value, with the two read times compared, since the venue's stored reading for those keys is the per-coin one.
- `no writer` was applied on the screen-book rows only, because the plan scopes the null-value cause to the Key-list screen cell, and the other books read `screen not read`.
- Per-coin readings print asset, amount (at most 8 places) and whole-dollar value inside a `[d:map ...]`, which check 2 does not resolve; the generator took them from the same `coins` field the cell cites.

### Additions removed after review

A first pass added an `anchor minus stored equity` or `units differ` clause to arm-1 MT5 Agreement cells and an all-venues key-count row to the verdict table. Neither is in the plan or the tracer form, so both were removed in head 78b22e033.

### Auto-fixed issues

None.

## Not done, stated plainly

- No `gsd_run` state handler was run (STATE.md, ROADMAP.md and state.json are untouched), and BASE-01 and BASE-02 are not marked complete: Plan 05 still adds Parts C and D.
- No entry was appended to the broken-windows ledger, because the phase constraint forbids a change outside the phase directory.
- Check 4 was not run: Part C has no row yet.
- The per-coin and Deribit-style computed cells (`[d:...]`) are not resolved by check 2; their inputs are the cited fields.

## Auth gates

None.

## Known Stubs

None. Part C holds its header only, by plan (Plan 05).

## Threat Flags

None. Tracked text carries labels and cited stored values only; check 7 found no leak class, and no census-class value of a single MT5 key is cited.

## Commits

- head 6f1ce0283: Task 1, Parts 0 and A
- head ed486ea2e: Task 2, Parts B1 and B2
- head 78b22e033: review amendments (timed-out job named, two additions removed)

## Final check run

`node 287-CHECKS.mjs --require-capture 1 2 3 5 6 7`, no `--files`, so the 7b diff scope ran and this SUMMARY was a check 7 deliverable. Exit 0. The REVIEW digit-run lines (the PLAN files' estimate lines, unchanged since Plan 03) and the 7b path lists are omitted here:

```text
check 1: PASS (cells 778, files 1)
check 2: PASS (citations 822, resolved 822)
check 3: PASS (read-time cells 182)
check 5: PASS (books 6, moved 0)
check 6: PASS (files 24)
check 7: PASS (files 19, deliverables 7)
  - 7b paths changed by non-release commits since the merge base: 19
  - 7b paths changed by 287 plan commits: 7
```

## Self-Check: PASSED

- FOUND: `287-BASELINE.md` and this SUMMARY in the phase directory
- FOUND as ancestors of HEAD: head 6f1ce0283, head ed486ea2e, head 78b22e033
- Parts A, B1 and B2 hold 30 key rows each, the roster's count
- No file was deleted by any of the three commits
