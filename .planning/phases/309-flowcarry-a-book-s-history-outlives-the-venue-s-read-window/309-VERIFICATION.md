---
phase: 309-flowcarry-a-book-s-history-outlives-the-venue-s-read-window
verified: 2026-12-23T01:30:00Z
status: gaps_found
score: 4/7 must-haves verified
verified_at_sha: e704629e40693b14ed58e7f91249fb8934c21617
drift_subjects:
  - analytics-service/services/job_worker.py
  - analytics-service/services/broker_dailies.py
  - analytics-service/services/exchange.py
  - analytics-service/services/equity_reconstruction.py
  - analytics-service/services/allocator_positions.py
  - analytics-service/tests/test_flowcarry_read_window.py
  - analytics-service/tests/test_binance_wallets.py
  - analytics-service/tests/test_bybit_btc_anchor_derive.py
  - analytics-service/tests/test_okx_composite_reach.py
  - analytics-service/tests/test_upnl_venues_binance.py
  - supabase/migrations/20261224056000_bridge_outcomes_stay_valid_and_owned.sql
  - supabase/migrations/down/20261224056000-rollback.sql
  - supabase/tests/test_bridge_outcomes_decision_delete_cascade.sql
  - src/app/api/bridge/outcome/route.ts
  - src/lib/bridge-outcome-schema.ts
behavior_unverified: 0
overrides_applied: 0
gaps:
  - truth: "Criterion 6: an outcome older than 365 days can still be edited"
    status: partial
    reason: "True for a direct UPDATE in the database, which is all arm OD11 tests. False for an allocator using the app: the only app writer is the upsert in POST /api/bridge/outcome, and it still refuses an allocated_at more than 365 days before today."
    artifacts:
      - path: "src/app/api/bridge/outcome/route.ts"
        issue: "BODY_SCHEMA rejects allocated_at < today - 365 days. Past that, the upsert's proposed row has created_at = now(), and PostgreSQL checks CHECK constraints on the proposed row before ON CONFLICT, so the new bridge_outcomes_allocated_at_check refuses it (23514)."
      - path: "src/lib/bridge-outcome-schema.ts"
        issue: "ALLOCATED_FIELDS, the client-side twin, applies the same limit from today."
    missing:
      - "Let the route edit an existing aged outcome: an UPDATE of the stored row, with the date window judged against its created_at, and a test that sends the unchanged old date"
      - "Or an accepted override that narrows the clause to the stored row (cascade, nightly batch, direct UPDATE), and a PR D changelog line that says only that"
  - truth: "Criterion 5: a Binance key's anchor counts every stable coin, BTC and euro it books as a flow"
    status: partial
    reason: "True in the single-key derive. False for a Binance key read as a composite member: run_stitch_composite_job prices and books its BTC deposit as a flow and leaves the BTC balance out of its anchor, so its returns before the first mark use too small a base, with no flag. Booked as 309-COMPOSITE-ANCHOR-WITHOUT-BTC, but the ROADMAP criterion was not narrowed."
    artifacts:
      - path: "analytics-service/services/job_worker.py"
        issue: "run_stitch_composite_job hands the anchor an eur_rate_reader only; its comment says 'No close reader: BTC stays outside this anchor'. fetch_bybit_anchor_with_btc does not parse BTC without a reader."
    missing:
      - "Pass the stored BTC close to the member's anchor and degrade the member when that close is missing, as the euro rate already does, with a test for a member that deposits and holds BTC"
      - "Or an accepted override that limits the clause to the single-key derive"
  - truth: "Criterion 7: the edit and both lines (RED and GREEN) are recorded in the plan SUMMARY"
    status: partial
    reason: "Record only. 309-02-SUMMARY.md lists the RED lines of B1 to B13 and no GREEN line after the last restore. The gates themselves are green: this verification ran them at the verified commit."
    artifacts:
      - path: ".planning/phases/309-flowcarry-a-book-s-history-outlives-the-venue-s-read-window/309-02-SUMMARY.md"
        issue: "No GREEN line"
    missing:
      - "Add the GREEN reading for the PR B gates"
human_verification:
  - test: "When the first Binance key is connected, read whether its futures balance read answers for a key without the futures-trading permission"
    expected: "The derive anchors the key on spot plus USD-M futures. If the venue refuses the read, the derive fails and names the key; it never stores a spot-only anchor."
    why_human: "Whether Binance lets an accepted, read-only key read that wallet is a venue fact. No Binance key exists to ask. The failure direction is proven in code."
---

# Phase 309: FLOWCARRY Verification Report

**Phase Goal:** History that has aged out of a venue's read window stays correct in the stored book. The phase also closes the gaps that would hit a first Binance key, and the `bridge_outcomes` constraints that refuse or allow the wrong writes.
**Verified:** 2026-12-23
**Code read:** plans 01 and 02 at `e704629e40693b14ed58e7f91249fb8934c21617` (PR A #1593 and PR B #1598). Plan 03 at `6cff1c434ee08adecac1fdb11add2758b5bbc71a`. Its branch was rebased during this verification; the migration, rollback and gate file are byte-identical to `450e06c1f`, the commit named in the task, and to `4d0d63011`, the commit both database reviewers read.
**Status:** gaps_found
**Re-verification:** No, initial verification

## Verdict

The core of the phase holds. The Bybit write floor, the flow carry and the frozen OKX days do what criteria 1 to 4 ask. I looked for a way to count a flow twice or lose one at the floor and found none.

Two criteria are met on the main path and not on a second path that their wording covers. A third misses one line of its record.

1. An allocator still cannot edit an outcome older than 365 days in the app, because the route refuses the old date.
2. A Binance key inside a composite still leaves its BTC out of its anchor.
3. The plan 02 SUMMARY has no GREEN line.

None of the three touches PR A, the part with the 2027-01-22 deadline.

## Since the verdict (2026-12-24)

The verdict above is the verifier's, issued at `verified_at_sha`, and it stays `gaps_found`. What changed after it:

- **Everything in this phase is merged.** #1599 (v0.133.162.89), #1593 (v0.133.162.118) and #1598 (v0.133.162.129), and the follow-up #1659 (v0.133.162.126). PR A is live before its deadline. The migrations `20261224056000` and `20261224056500` are applied on PROD.
- **Criterion 7 is closed.** The plan 02 SUMMARY has its GREEN line.
- **Criteria 5 and 6 are still open.** Both are booked, `309-COMPOSITE-ANCHOR-WITHOUT-BTC` and `309-OUTCOME-EDIT-DATE-LIMIT`. The founder accepts or routes them.
- The outcome migration was renumbered from `20261224010000` to `20261224056000` before the merge. The report below uses the old number's content.
- #1598 changed after `verified_at_sha` (`309-REVIEW.md`, B-09) and #1659 is newer than this report. Reviews and CI cover both; this verification does not.

## Not live yet (as of 2026-12-23, superseded by the section above)

Nothing in this phase is merged or deployed. On 2026-12-23 PR #1593 and PR #1598 were open with checks still pending. PR D is stacked on Phase 305 PR-1 and PR-2 and merges after them. Its migration is applied to neither TEST nor PROD. Until PR A is merged and the analytics service is redeployed, the 2027-01-23 damage is still ahead.

## Goal Achievement

### Observable Truths

| # | Criterion | Status | Evidence |
| --- | --- | --- | --- |
| 1 | No Bybit derive writes or deletes a day it did not read whole, both modes | VERIFIED | `_bybit_write_floor_day` is the day after the walk's start. It bounds both payload builders, the reconcile span and the short exit. `test_bybit_edge_day_is_not_rewritten[key, strategy]` freezes the clock at 2027-01-23T00:45Z and passes |
| 2 | An aged-out flow is stored exactly once, the venue's version wins while served, a second derive changes nothing | VERIFIED | See "Criterion 2 in detail" |
| 3 | No OKX day older than the archive floor is rewritten, marked or not | VERIFIED | The `min(floor, covered_from)` carve-out is gone. `test_okx_marked_day_older_than_the_floor_is_frozen` plants 0.5 on a marked day in both modes and finds it unchanged; with the carve-out back the marks step would overwrite it |
| 4 | A funded key with marks and no trades derives to a mark-only series | VERIFIED | `gap_fill_daily_returns` returns an empty series on a date index. `test_a_funded_key_with_no_trades_derives[bybit, okx]` compares the rows with the stated account |
| 5 | The Binance anchor covers what it books, the futures wallet is read, a composite keeps aged-out rows | FAILED (partial) | Futures wallet, single-key anchor and composite rows are verified. The BTC of a composite's Binance member is not in its anchor |
| 6 | Outcomes: delete, owned columns, aged edit, reviewers clean | FAILED (partial) | Delete, columns and reviewers are verified. The aged edit works in the database and not through the app |
| 7 | PROOF-01 with edit, RED and GREEN recorded | FAILED (partial, record only) | Plans 01 and 03 complete. Plan 02 has no GREEN line |

**Score:** 4/7 truths verified (0 present, behavior-unverified)

### Criterion 2 in detail

The replay test does not check the derive against itself. `World` states an account forward in timed events, the fake venue serves only what the real one would at the frozen clock, the real derive runs over one persistent store, and the stored rows go through the real `replay_key_equity`. It covers 30 consecutive nights on Bybit and 37 on OKX.

- **Counted once at the boundary.** The hard case is a deposit at 00:05Z that `apply_marks` stores on the day before. On the night the floor reaches its own day the venue still serves the original while the stored copy sits below the floor. The carry is keyed on `placed_from`, so that copy is left out. `test_a_flow_moved_across_the_floor_counts_once` checks the nights on both sides, and `test_a_moved_flow_is_kept_whole_or_not_at_all` checks that the three entries of a move stay together.
- **One source per day.** When a stored day is carried, the venue's flows and flow instants of that day are dropped before the marks step, so a carried flow is not moved a second time.
- **Second derive.** Every replay night runs twice and compares the rows, the net flows and the raw flow list. All are equal.
- **Failure paths I traced.** A failed read of the stored row retries before anything is written. An unreadable entry is refused, not dropped. A refused marks step returns before the inputs row is written. Naming a refused key writes a separate `read_incomplete` row. None of these can replace the stored flows with a shorter list.
- **Rows written before this phase** have no `placed_from`. That would matter only if such an entry sat at the floor on the first night. The phase's PROD reading (first Bybit flow 2026-01-22, every OKX flow list empty) puts none there.

One narrow deviation, declared as D-04 and not counted as a gap: on the single day before the floor the stored copy wins, although Bybit still serves that day's transfers. The stored copy was the venue's version the night before, so only a venue correction first made on that one night would be missed.

### Criterion 5 in detail

- **Verified.** `read_wallet_balance` adds the USD-M `balance` field, without open profit, coin by coin. The anchor, the mark, the holdings and the key card all call it. A failed or malformed futures read is an error, never a spot-only figure. A missing BTC close or euro rate stops the single-key derive before the combine and names the key.
- **Verified.** A composite keeps a Binance or Bybit member's rows older than its read, inside that member's window. A part-read day fills a gap and never replaces a stored row.
- **Not met.** In `run_stitch_composite_job` the member's BTC deposit is priced by `_resolve_ccxt_flow_price_index` and booked, while its anchor call passes no close reader. The review found this (B-06) and booked it. No live book is affected: PROD held no Binance key, and its composites are all Deribit.

### Criterion 6 in detail

- **Delete.** Both kind CHECKs accept `former_match_decision_id`, which the sync trigger owns. OD9 deletes a remove and a modify decision and still refuses an outcome that belongs to nothing.
- **Columns.** Table-level INSERT and UPDATE are revoked before the column grants. The nine granted columns are exactly the nine the route sends. The migration proves this from the catalogue and aborts on a miss. OD10 pins it with a list typed by hand.
- **Aged edit.** The new CHECK counts from `created_at`, so a stored row no longer expires. The route judges the date against today, so re-sending an old outcome with its own date is refused. The constraint order in the gap entry is from PostgreSQL's documented insert path; I ran no database. The drafted PR D changelog line "An outcome can still be edited ... a year after it was recorded" says more than the app does. PROD held no outcome row, so nobody is affected today.
- **Reviewers.** `309-REVIEW.md` records migration-reviewer and rls-policy-auditor clean on `4d0d63011`. This is the record; I did not re-run them.

### Key Links

| From | To | Status |
| --- | --- | --- |
| stored `key_inputs` row | `_parse_stored_flows`, then `_flows_to_carry` | WIRED, read by the key row's own user id and key id |
| carried flows | `apply_marks` and the stored row, not the combine | WIRED |
| write floor | upserts, deletes, short exit, unit segments | WIRED, one variable for all |
| `read_wallet_balance` | anchor, mark, holdings, key card | WIRED |
| stored BTC close | Binance anchor, single-key derive | WIRED |
| stored BTC close | Binance anchor, composite member | NOT WIRED (gap) |
| migration grants | the route's nine upsert columns | WIRED, names match |

### Behavioral Checks

One run at the verified commit, from `analytics-service/`, of 15 test files this phase touches, among them `test_flowcarry_read_window.py`, `test_binance_wallets.py`, `test_okx_composite_reach.py`, `test_bybit_btc_anchor_derive.py`, `test_upnl_venues_binance.py`, `test_nav_marks_derive_apply.py` and `test_stitch_composite_job.py`.

| Result | Status |
| --- | --- |
| 806 passed, 1 failed | PASS |

The one failure is `test_ccxt_semantics_binance_portfolio_margin_total_includes_um_and_cm_unrealized`, the known local-only one (older ccxt on this laptop). The SQL gate was not run here, because no database access was allowed. The executor's saved log shows all 12 arms red on their own mutation and `biting: 12`.

### PROOF-01

I edited no code. The tests named for N1 to N13 and B1 to B13 exist, and the executor's saved logs carry the recorded failure counts. For the central gates I checked by reading that the named neuter must turn the test red. OD9 to OD12 each carry a mutation the runner executes.

### Requirements Coverage

| Requirement | Status |
| --- | --- |
| PROOF-01 | PARTIAL: only the plan 02 GREEN line is missing |

The ROADMAP maps no other requirement to this phase.

### Anti-Patterns

No debt marker was added. `309-REVIEW.md` still says `status: in_progress` in its frontmatter, although its last rounds read clean.

### Recorded limits, not gaps

`309-TINY-BASE-AT-THE-READ-EDGE`, `309-BINANCE-OTHER-WALLETS-UNREAD`, `309-COMPOSITE-REMOVED-MEMBER-ROWS` and `309-NEGATIVE-BALANCE-DROPPED` are booked in `TODOS.md`. None contradicts a criterion's wording.

### Human Verification

**First Binance key.** Read whether its futures balance read answers. Accepted keys lack the futures-trading permission, and only the venue can say whether that blocks the read. If it does, the key fails loudly and is named.

The night of 2027-01-23 is not listed. The frozen-clock test runs that exact instant, so it can be judged from code.

### Accepting a gap instead of fixing it

Both code gaps may be deliberate. To accept one, add an override here and narrow the ROADMAP wording:

```yaml
overrides:
  - must_have: "an outcome older than 365 days can still be edited"
    reason: "why the stored row alone is enough"
    accepted_by: "name"
    accepted_at: "ISO timestamp"
```

### Order of work

The gaps do not need to hold PR A. The composite anchor can join PR B or stay booked under an override. The outcome route is TypeScript, so it belongs in its own PR after the migration.

---

_Verified: 2026-12-23_
_Verifier: Claude (gsd-verifier)_
