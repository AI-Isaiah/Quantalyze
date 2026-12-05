# Phase 261: UNITSWITCHEDGES - Context

**Gathered:** 2026-12-01
**Status:** Ready for planning (autonomous smart discuss 2026-12-01; the two founder-facing questions were relayed through the coordinator)

<domain>
## Phase Boundary

The five Phase 256 OKXUNITSWITCH review round 3 survivors routed here (`256-REVIEW.md` round 3: R3-02, R3-04, R3-05, R3-07 and the silent-failure hunter's SF3-01) are fixed in the unit-switch seam (`services/unit_switch_series.py` `build_switched_series`, `services/job_worker.py` `_read_stored_unit_segments` / `_unit_segments_payload` / `_book_switched_series` / `_switched_key_usd`). Each gets a test RED on the Phase 256 code and GREEN after the fix (PROOF-01), and the founder's switched OKX account's figures do not move (SC-2, a pinned regression arm on the measured shape).

Out of scope: R3-01, R3-03, R3-06, SF3-02, SF3-03 (fixed before 256 shipped); the three Phase 262 parts (262 owns them, and SF3-01 re-bases on 262's `bills_from_day` funding bound, already on main); the four Phase 263 OKXREACHEDGES limits; a second switch; reading marks across the keys of one account (see Deferred).

PROD reading at discuss (2026-12-01, marker query first, read only, no ids recorded): 3 switched strategies, `unit_segments` USD to 2026-11-20 and BTC from 2026-11-21, 0 withheld and 0 unpriced days, `computation_status` complete; their keys' first stored mark is 2026-10-26, before the coin's first bill. All 5 PROD OKX keys carry `api_keys.venue_account_id`. None of the five survivors reaches this account today: no re-point (R3-02), the first mark predates the move (R3-04, R3-07, SF3-01), and R3-05 needs a flow before the first mark's read (10-26's read on 10-27; unmeasured, the planner measures it for the SC-2 arm).

</domain>

<decisions>
## Implementation Decisions

### R3-02: what the stored record binds to
- Coordinator decision 2026-12-01 (a technical choice inside the ROADMAP's "the stored record binds to the exchange account, not the key"), option A of three: the record gains an `account_binding` beside the existing `key_binding`. It is an HMAC-SHA256 of (the record's scope + the key's `api_keys.venue_account_id`, the OKX `account/config` uid) under an existing server-side secret, never the uid itself and never a plain hash (an OKX uid is a ~17-digit number a visitor could brute-force from an anon-readable column, the R3-01 lesson). A stored record is accepted when EITHER binding matches the current key; every derive rewrites both. A key with no stamped `venue_account_id`, or a worker with no secret, writes and matches the key binding only (today's behaviour). No migration. — **Reversibility:** costly — every stored record and the anon-readable `unit_segments` column carry the field, and changing the digest or secret later un-binds every record. Rejected: (B) a plain salted SHA-256 of the uid (brute-forceable); (C) matching the old key's digest among the owner's same-account keys (fails when the old key is deleted before the next nightly derive, the usual re-point flow, because ApiKeyManager hard-deletes keys).
- Known limit, recorded and not fixed: a secret rotation together with a re-point before the next derive un-binds the record (each alone does not). Marks are read per key, so after a re-point the new key has no marks before its own first day (see Deferred).
- A different-account re-point still derives from scratch (R2-05 stands).

### R3-07: a key with no mark before the coin
- Founder ruling 2026-12-01 (in chat, relayed by the coordinator), verbatim: "Estimate from holdings". Option B of three offered: (A) name the rescale with a DQ warning; (B) value the held BTC's daily move on the mixed days from `allocator_holdings` and fold it into the USD run; (C) both. — **Reversibility:** costly — a new money-math path whose estimates become stored history.
- Rule: on each mixed day d (after `mixed_from_day`, through S) that the USD run rolls back through, the unbooked move `U_d = qty(d-1) x (close_d - close_{d-1})` is added to the booked P&L, with `qty(d-1)` = the spot coin `value_usd` of the holdings row describing the end of d-1 (stamped asof d) divided by `close_{d-1}`. The estimate's nature is documented in code: holdings are snapshots taken around 01:00Z on the asof day and valued at their own price, so the quantity is approximate by the coin's move between the day's close and the snapshot.
- Scope: only keys with no mark on or before `mixed_from_day` (the R3-07 regime, plus the R3-04 regime where the first mark falls inside the move). Where a mark predates the move nothing changes, so the founder's account (first mark 2026-10-26) is byte-identical in strategy and key mode (SC-2).
- An estimated mixed day is not withheld: it gets its estimated return in the headline and in the USD segment, and is listed in `estimated_days` (never also in `withheld_days`).
- ⭐ **Review round 1 rulings 2026-12-01 (coordinator, both option A, house rule: never invent data).** WR-02: accepted and recorded, no code. Holdings rows exist only from a key's first poll (the history reconstruct is retired) and marks from its first derive, so for a key connected mid-move the mixed days before connection have neither holdings nor marks; all or nothing then withholds them and raises `mixed_days_unvalued`. The estimate runs for keys whose holdings history starts before their marks (legacy keys, lagged or failed marks). No honest value exists for the pre-connection days. WR-01: fail closed on a late snapshot. A later same-day poll (manual sync, retry, first poll at connect) overwrites the asof-day row with a later snapshot, outside the approximation accepted above. A coin holdings row whose `updated_at` is 06:00Z or later on its asof day counts as missing for the estimate (the run withholds and flags). Threshold from a PROD measurement 2026-12-01 (marker query first, read only): the `poll-allocator-positions` cron runs `0 1 * * *`; over the last 60 days of spot rows, `updated_at - asof 00:00Z` is p50 1.16 h, p90 4.16 h, p99 4.23 h, max 4.29 h on every venue except 2 OKX rows over 6 h (one at 21 h); 06:00Z clears the normal window with margin. CR-02 (fixer): the poller's named price-gap row (`raw_payload.price_gap`, or a present non-positive `mark_price` on a non-stable symbol) counts as missing, never as a zero holding.
- The new path needs an independent oracle test (a money-math invariant computed without the builder, e.g. the true NAV path of the 256 round-3 fixture), not a re-run of the code under test.
- A mixed day with no holdings row is never given an invented value. Coordinator decision 2026-12-01 (house rule: never invent data), option A of three: all or nothing per run. If every mixed day the run rolls back through has a holdings row, the run is estimated. If any lacks one, that run makes no estimate: its mixed days are withheld by name (the Phase 256 behaviour) and the row carries a DQ warning `mixed_days_unvalued` (complete_with_warnings) saying the earlier USD returns are not adjusted for the coin held during the move. Rejected: (B) a missing day's move read as zero, (C) only the missing day withheld around a zero; both invent a value, because one unknown move makes every earlier level unknown. ~~Key mode adds the withheld days to `key_inputs.unpriced_days` in both cases, so the compose names them.~~ ⛔ **RE-RULED 2026-12-01 (coordinator, option A, after research measured it):** in the no-estimate fallback, key mode stays exactly as Phase 256 left it. The withheld days are NOT added to `key_inputs.unpriced_days`, and the key keeps the benign `missing_return_inside_coverage` flag. Reason: with them added, the real `compose_allocator_equity` returns the BLOCKING `key_inputs_mismatch`, because the compose cannot name a hole without the level on the day before it, and that level is the unknown figure. Blocking a whole allocator book over a rare missing snapshot is worse than the flagged disclosure the 256 path already gives. A compose test pins this fallback shape. In the estimated regime nothing is withheld, so key mode is unaffected. `U_d` never enters key-mode `day_pnl`, because an estimate is not booked P&L.
- Coordinator decision 2026-12-01: the estimated days are named to viewers. The record gains an additive `estimated_days` list, and the factsheet adds one line beside the existing unit-switch notes, draft copy: "USD returns on N days of the move into BTC are estimated from daily holdings: <days>." (unit and dates from the record, app date format; no literal unit or date in code).

### Decided autonomously
- [R3-02] Q: 'Which existing server secret keys the HMAC' → Selected: 'INTERNAL_API_TOKEN, read at call time (the rate_limit.py precedent), with the fixed domain-separation prefix unit_segments.account_binding.v1 in the message; not KEK, the credential-encryption root' — the coordinator approved it; recorded here because changing it later un-binds every stored record (the key binding still matches, so one derive re-binds).
- [R3-02] Q: 'What happens when a stored record matches neither binding' → Selected: 'Unchanged behaviour (derive from scratch, R2-05) plus a named WARNING log line (closed token and funding label only, no digest, uid or key id)' — a log line.
- [R3-07] Q: 'A holdings day where some spot rows were unparseable' → Selected: 'The estimate fails closed: any skipped spot row in the mixed span counts as a missing day (all or nothing applies)' — one condition.
- [R3-07] Q: 'Viewer copy for mixed_days_unvalued' → Selected: 'None new: the withheld-days note already names the days; the flag promotes complete_with_warnings' — no copy to undo.
- [SC-2] Q: 'R3-05 is not regime-gated; does it move the founder account' → Selected: 'Measured 2026-12-01 on PROD (marker query first, read only): the four OKX keys of the account store an empty flows window in key_inputs, and the first mark (2026-10-26) was read 2026-10-27 04:41Z to 05:53Z, so no flow is moved into the first mark and the early run is unchanged; the SC-2 arm pins it anyway' — measurement.
- [R3-04] Q: 'What happens when the first mark falls on a mixed day (mixed_from_day < first_mark <= S) and the run is NOT estimated (a holdings row is missing, per the R3-07 ruling; an estimated run carries U_d on those days, publishes them as estimated_days and withholds nothing)' → Selected: 'That mark day is withheld too (the withholding condition becomes <= first_mark in that case), so r_S is NaN, apply_marks rule 4 pins the mark with no row and the next mark chains from it; the day is named in withheld_days like the other mixed days' — one comparison in the builder, the review's own fix text.
- [R3-05] Q: 'How does the early (mark-anchored) run place a flow that rule 10 moves into the first mark' → Selected: 'By the same rule as apply_marks: the amount placed_flow_instants moves into first_mark counts as a flow ON first_mark in the early run and is left out of first_mark + 1, so the early run and the apply agree; the first mark's read_at and the derive's flow instants reach the builder as inputs (the builder stays pure)' — local to the builder's early run and its caller.
- [SF3-01] Q: 'Where does mixed_from_day come from once the coin bills leave the bills window, or the switch comes from the stored record' → Selected: 'The record persists mixed_from_day (an ISO day, additive field in unit_segments v1 and in the key_inputs record); the derive uses the earlier of the census first day and the stored day, and the stored one when the census has no coin bill' — additive JSON field that old readers ignore (the TS parser ignores unknown keys).
- [SC-2] Q: 'How is the founder's account pinned' → Selected: 'A regression arm on the measured shape (marks from before the coin, S = 11-20, the 256 founder fixture) asserting the headline and unit_segments are byte-equal before and after the phase' — test-only.
- [PROOF-01] Q: 'Gate shape' → Selected: 'Each gate RED on the Phase 256 code or a neutered copy with its named arm first, restored from a byte backup (cp back, cmp), then GREEN, recorded verbatim in the plan SUMMARY' — test-only (ROADMAP SC-3).

### Claude's Discretion
- Internal names, test file placement, and how the plans split the five items (the shared builder/payload files mean they should land in one PR unless the planner finds a reason to split).

</decisions>

<code_context>
## Existing Code Insights

### Reusable Assets
- Account identity: `api_keys.venue_account_id` (OKX `account/config` uid), stamped by `services/account_identity.py`; Phase 259 compares the live uid with it (`_check_account`). The key row the derive holds (`ctx.key_row`) is the place to read it from; whether its select carries the column is for the planner to check.
- `services/nav_marks_apply.py` `placed_flow_instants(flow_instants, mark_day, read_at)`: the one statement of rule 10, which the early run must share (R3-05).
- `services/rate_limit.py`: an existing HMAC-SHA256 under a server-side secret (precedent for a keyed digest).
- `_key_binding` (`job_worker.py`): the R3-01 digest of the key id, salted with the record's scope.

### Established Patterns
- Refusal by closed token; transient vs permanent sets (`_UNIT_SWITCH_TRANSIENT_TOKENS`).
- `unit_segments` v1 is additive: new fields are present-only, and `parseUnitSegments` (TS) and `_stored_unit_switch` (Python) ignore unknown keys.
- Guard keys (`NAV_TWR_GUARD_KEYS`) promote a row to `complete_with_warnings`; annotations stay outside the set. A new DQ flag moves several censuses (Python pins and TS readers); the planner greps them all.

### Integration Points
- Strategy mode: `_read_stored_unit_segments` (binding check), `_unit_segments_payload` (record write, called at both the key-mode and strategy-mode sites), the CR-02 prior arm (`_unit_switch_read is None and _stored_switch is not None`).
- `_book_switched_series`: `usd_marks` (from `read_key_marks`, per key) and `mixed_from_day=(read.census.get(switch.coin) or (None,))[0]`.
- Key mode: `_switched_key_usd` (`unpriced = list(coin.unpriced_days)`), the `key_inputs` payload's `unpriced_days`.
- Coordination: 259 OKXARCHIVEFILLS and 263 OKXREACHEDGES also edit OKX code in `job_worker.py`; overlap is checked before merge.

</code_context>

<specifics>
## Specific Ideas

- The 256 review round-3 fixture (days 11-05 to 11-26, USDT +100/day 11-06..11-14, 75 % into BTC at end of 11-14, BTC +1.67 %/day 11-15..11-19, the rest bought end of 11-20 leaving 0.3 % USDT, holdings asof next day, marks at 05:30Z next day) is the shared fixture; its executed figures are the RED evidence: R3-04 marks from 11-17 read 11-17 as +0.00000 % against a true +1.26242 %; R3-05 a 500 USDT deposit at 03:00Z on 11-09 with the 11-08 mark read at 05:30Z reads 11-06 +1.03093 % against +1.08696 %; R3-07 no marks reads 11-10 +0.97530 % against +1.04167 %.
- R3-02's executed outcomes on the 256 code: within 14 days of the first coin bill a re-pointed key's derive refuses `ambiguous_boundary`; later, `bills_precede_majority_beyond_tolerance`; once the coin bills leave the window the switch is silently lost. Tests cover a same-account re-point inside and beyond the bills window, and a different-account re-point (which must still derive from scratch, R2-05).

</specifics>

<deferred>
## Deferred Ideas

- Reading marks across the keys of one account after a re-point (the new key has no marks before its own first day, so a re-point inside the bills window rebuilds those USD days on the R3-07 path). Predates round 3 (the review says so) and would risk moving the founder's figures (4 keys on one account). Recorded as a known limit, not booked unless the founder asks.

</deferred>
