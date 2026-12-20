---
phase: 287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su
plan: 06
subsystem: records
tags: [base-03, mt5-credit, funded-wallets, identity-stamping, citation-grammar]

requires:
  - phase: 287
    provides: "287-CAPTURE-PROTOCOL.md, 287-CHECKS.mjs, the sealed 2026-12-20 capture and the manifest (plans 01 to 03)"
provides:
  - "287-BASE03.md: MT5 credit per key from stored readings, broker-report aggregate and dated readings, seven venue documents, funded wallets per OKX and Bybit key, identity stamping per book and venue"
affects: [287-07, 295, 298]

actuals:
  tokens: "10,591"
  tasks: 2
  commits: 3
plan_head_before: head 554b324bc
plan_head_after: head 1e3de951c

key-files:
  created:
    - .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-BASE03.md
  modified: []

key-decisions:
  - "The plan's identity-verdict rule is applied as written: with no live key on a venue the live-key conditions hold with nothing to test, so the verdict reads consistent with, and the cell states the 0 of 2 stamped, all disconnected facts beside it"
  - "Verbatim vendor quotes are cited through a computed map in Part 2, and one quote has two sample figures withheld, because check 2 wants the verbatim string and check 7 refuses a five-digit run"
  - "Broker-report evidence stays aggregate: report counts and date-ordered readings, no key row, no per-source breakdown anywhere in tracked text"

requirements-completed: []

duration: about 20 minutes by the clock
completed: 2026-12-20
status: complete
---

# Phase 287 Plan 06: BASE-03 MT5 credit, funded wallets, identity stamping Summary

**All 11 MT5 keys carry a credit verdict with its source class (7 read credit plus floating profit was 0 on stored days, 4 are not measurable from stored readings), the 10 OKX and Bybit keys each name the wallet their stored reading covers and the one it cannot see, and the 14 book-and-venue rows carry an identity verdict with the stamp-is-undated limit.**

## Verification

Run from the phase worktree with the capture exported, `--require-capture --files` on `287-BASE03.md`, checks 1, 2, 3 and 7, unpiped, exit 0:

```text
check 1: PASS (cells 247, files 1)
check 2: PASS (citations 407, resolved 407)
check 3: PASS (read-time cells 7)
check 7: PASS (files 1, deliverables 1)
  - 7b diff scope: skipped (--files)
```

Plan gates on the finished file:

| Gate | Result |
|---|---|
| `node scripts/verify-plan-anchors.mjs` on the plan | 8 claims checked, no stale claim, exit 0 |
| Credit-phrase grep (a line stating the credit itself as zero) | 0 lines |
| Part 1 key rows naming the broker source | 0 |
| Venue-document ids present | 7 of 7 |
| Row counts against the capture | Part 1 11 of 11, Part 2 10 of 10, Part 3 14 of 14 |
| Every `Balance in unseen wallets` cell reads `not visible to any stored reading` | 10 of 10 |
| Every Part 3 verdict ends with the stamp limit | 14 of 14 |
| Broker-report tables holding a key label | 0 |

The final run on the finished plan, with this SUMMARY as a deliverable and the 7b diff scope, is pasted under "Final check run".

Negative controls on scratch copies, each turning the named check RED:

| Mutation | Check that fired |
|---|---|
| a per-key open-P&L-0 mark count cited on a Part 1 key row | check 7, `name-binding` |
| a per-key broker-credit citation on a Part 1 key row | check 7, `name-binding` |
| one stored day count changed by 1 | check 2, `value-mismatch` |
| a verdict rewritten to state the credit itself as zero | the credit-phrase grep, 1 line |

## Accomplishments

- **Part 1.** One row per MT5 key (11), from the holdings-poll stored days. 7 keys read `credit plus floating profit was 0 on <n> stored days (latest 2026-12-20)` with source class `stored_equity_balance`. 4 keys read `not measurable from stored readings`, because no stored day has equity equal to balance. The credit itself is never written as zero. The aggregate over all 11 keys gives 7 keys with an equal day and 208 marks with open P&L 0, cited to the `all-mt5` row only. No MT5 key row carries a mark count.
- **Equity relation.** No vendor page states it: `mt5-equity-definition` is `not found`, and its row lists the pages tried. The Part 1 sentence carries `[ASSUMED: MT5 equity = balance + credit + floating profit, not vendor-stated; RESEARCH A1]`. The seven source-class cells above rest on it, so they are as strong as that assumption.
- **Broker reports.** Aggregate only: 3 reports read, 3 read zero, 0 read nonzero. The readings table lists the three reports in date order with the verbatim `Credit Facility: 0.00` line and no key label. Nothing nonzero was seen, so nothing raises F-9 from this source.
- **Venue documents.** Seven rows, each with its URL and fetch time. Five carry the verbatim quote. One (`mql5-python-account-info`) has two vendor sample figures withheld (deviation 1). One (`mt5-equity-definition`) is the `not found` record.
- **Part 2.** The 10 OKX and Bybit keys. OKX covers the trading account and cannot see the funding account, at `GET /api/v5/asset/balances`, confirmed by the fetched doc (RESEARCH A2 settled). Bybit covers the UNIFIED wallet and cannot see the FUND wallet, nor, under UTA 1.0, the CONTRACT account. Every unseen balance reads `not visible to any stored reading`. Mark refusals as stored: `dust` on id-7-OKX-1, `uta_wallet_mismatch` on id-17-BYBIT-1, none on the other 8. No key reads `account_mode_unsupported`.
- **Part 3.** 14 rows. All 30 keys carry no share marker and no same-account live key. Identity degrade reasons: none in any book. Verdicts: 6 `not applicable (one key on this venue)`, 7 `consistent with`, 1 `consistent with` with no live key to test (id-22-BYBIT, deviation 5). The audit log carries `api_key.account_duplicate_detected` events on two Deribit venues (id-7-DERIBIT and id-23-DERIBIT; Deribit is recorded only, out of scope per P-13), and no same-account live key remains on either. 62 api_key audit events name no roster key.

## Deviations from Plan

### Interpretations and recorded departures (no rule broken)

**1. [Check conflict] The `mql5-python-account-info` quote is not fully verbatim in the table.** The vendor's own sample reading in that quote holds two numbers of five or more digits. Check 2 wants the whole quote in the cell, and check 7 refuses a bare five-digit run. The cell carries every other character verbatim, writes `<withheld>` for those two figures, and cites the quote through `[d:map ...]`, which check 2 does not resolve. The sealed capture holds the verbatim quote and its sha256. Orchestrator: this is a conflict between two checks, not a plan error; the reading is a vendor doc example, not book data.

**2. [Interpretation] The not-measurable verdict names the count.** The cell reads `not measurable from stored readings (0 equal days)`. Check 2 needs a `0` token to resolve the cited `equal_days`; the suffix is that token.

**3. [Interpretation] Wallet cells are cited through a computed map.** The `Stored reading covers` and `Cannot see` cells hold the endpoint path and `[d:map [c:docs#...quote]]`, not the full quote repeated in 10 rows. The verbatim quotes sit in the Venue documents table.

**4. [Interpretation] Audit rows are cited by their raw capture label.** Check 2 resolves a row label through `labels.json` only when it starts with `id-`, and the `audit-...` rows of `identity` carry the book ordinal inside the label. Those citations therefore name the ordinal (for example `audit-b1-okx-api_key-decrypt`). An ordinal maps to no key, account or amount.

**5. [Interpretation] id-22-BYBIT reads `consistent with`.** Both its keys are unstamped and disconnected, so the plan's three conditions (every live key stamped, no identity degrade token, same-account live keys carry a marker) hold with no live key to test. The rule is applied as written. The cell states `0 of 2 keys stamped, all disconnected` beside the verdict. A stricter reader would call this row not consistent, because no key on the venue carries a stamp. **Orchestrator: decide whether the rule should count disconnected keys.** The id-23-DERIBIT row's one unstamped key is disconnected, and its cell says so.

**6. [Addition] Two sentences the plan did not name.** A sentence under Part 1 pointing to the vendor pages listed in the `mt5-equity-definition` row, and the count of 62 audit events attributed to no roster key under Part 3.

### Auto-fixed issues

None. Early drafts carried glosses not asked for (a meaning of `uta_wallet_mismatch`, a dust-floor remark, a frozen-reading remark, the disconnect time on revoked keys), and one wrong in detail. They were removed in head 1e3de951c, as in Plan 04.

## Residuals, stated plainly

- **Check 2 cannot tell equal-valued citations apart inside one cell.** 84 table cells carry two or more citations; in 55 of them two citations resolve to the same value (counts of 3, runs of 0, `null`, `true`), so one matching token satisfies both. The table contract fixes the columns, so the cells cannot be split. A separate adjacency pass over the finished file (the value written directly before its citation, 354 citations) found no value that disagrees with the capture; the only non-matches were phrasing forms. The file's values are interpolated from the same capture fields as their citations by the generator, so a hand edit is what the residual guards against.
- **Stored equity equal to balance is evidence about credit plus floating profit, not about credit.** That is why the verdict wording is fixed, and why it rests on RESEARCH A1.
- **A plain stamp is neither dated nor audited,** so no Part 3 verdict can say a stamp preceded a second key. Each carries that limit.
- **The funded-wallet gap is unsized.** Every OKX funding account and Bybit FUND wallet balance is not visible to any stored reading. Nothing was fetched from a venue.
- **A3 and A4 stand unverified** (ccxt's wallet scope; the Bybit mark reading the first wallet entry).

## Not done, stated plainly

- No `gsd_run` state handler was run: STATE.md, ROADMAP.md and state.json are untouched, and BASE-03 is not marked complete (Plan 07 files the findings).
- No entry was appended to the broken-windows ledger, because the phase constraint forbids a change outside the phase directory.
- Check 4 was not run: Part C is Plan 05's. The plan's own verification runs with `--files`, which skips the 7b diff scope; the final run below includes it.

## Auth gates

None.

## Known Stubs

None.

## Threat Flags

None. Tracked text carries labels and cited stored values only. No broker-report line is tied to a key, no mark count is printed for a single MT5 key, and no identity value, login or amount from a broker report was written.

## Commits

- head 7a56f0cc5: Task 1, Part 1, broker-report tables and venue documents
- head d20aac5f7: Task 2, Parts 2 and 3 and Limits
- head 1e3de951c: review amendments

## Final check run

`node 287-CHECKS.mjs --require-capture 1 2 3 5 6 7`, no `--files`, so the 7b diff scope ran, both deliverable tables were scanned and this SUMMARY was a check 7 deliverable. Exit 0. The REVIEW digit-run lines and the 7b path lists are omitted here:

```text
check 1: PASS (cells 1025, files 2)
check 2: PASS (citations 1229, resolved 1229)
check 3: PASS (read-time cells 189)
check 5: PASS (books 6, moved 0)
check 6: PASS (files 24)
check 7: PASS (files 21, deliverables 9)
  - 7b paths changed by non-release commits since the merge base: 21
  - 7b paths changed by 287 plan commits: 9
```

## Self-Check: PASSED

- FOUND: `287-BASE03.md` and this SUMMARY in the phase directory
- FOUND as ancestors of HEAD: head 7a56f0cc5, head d20aac5f7, head 1e3de951c
- Part 1, Part 2 and Part 3 hold 11, 10 and 14 rows, the capture's counts
- No file was deleted by any of the three commits; the three commits changed one file, `287-BASE03.md`
