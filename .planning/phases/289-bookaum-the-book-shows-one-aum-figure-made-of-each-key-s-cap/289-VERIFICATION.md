---
phase: 289-bookaum-the-book-shows-one-aum-figure-made-of-each-key-s-cap
verified: 2026-12-21T19:45:00Z
status: human_needed
score: 5/5 success criteria met in code; 2 founder-accepted interims and 4 deployed or founder checks remain
verified_at_sha: 19c546cd09c2967e5e5cd31404eb3ab4ef0cef5b
drift_subjects:
  - analytics-service/services/allocator_equity_compose.py
  - analytics-service/services/aum_basis.py
  - analytics-service/services/job_worker.py
  - analytics-service/services/allocator_positions.py
  - analytics-service/services/exchange.py
  - src/lib/aum-breakdown.ts
  - src/lib/queries.ts
  - src/lib/glossary.ts
  - src/app/(dashboard)/allocations/AllocationDashboardV2.tsx
  - src/app/(dashboard)/allocations/components/GlancePanel.tsx
  - src/app/(dashboard)/allocations/components/AumByStrategyTable.tsx
  - src/app/(dashboard)/allocations/components/NotInAumList.tsx
  - src/components/exchanges/AllocatorExchangeManager.tsx
behavior_unverified: 0
behavior_unverified_items: []
gaps: []
human_verification:
  - test: "SC-4 live re-measure on PROD (after the UI PR is deployed, i.e. after 155.2 passes): read api_keys.account_balance_usdt and the key_terminals of the latest allocator_equity_derived row for every MT5 key through the Supabase MCP (marker query first), and open Profile -> Exchanges"
    expected: "Every live key that holds a terminal prints a Balance equal to its S2 Capital with 'as of {reading day}'; no MT5 USD key prints a figure that differs from its book contribution (FIND-01/FIND-02 no longer reproduce); a key outside the book prints 'Balance —'"
    why_human: "The code side is verified, but the claim is about PROD data on a deployed build. The UI half is held under P-12 (it moves displayed MT5 figures) and cannot be deployed before Phase 155.2 passes."
  - test: "Founder UAT of the built UI on a deployed build (My allocation S1/S2/S3 for a one-strategy and a several-strategy book; Profile -> Exchanges S9 with a wallet-only key)"
    expected: "S1 shows one AUM figure with 'As of {day} · computed {time}'; S2 sums to it; S3 lists each departed or excluded key with its reason; S9 names the basis of a wallet-only key"
    why_human: "Visual and copy judgement (UI-SPEC fidelity); the seeded axe and reflow lane (21/21) proves no overflow or contrast violation, not that the screen reads as the founder approved."
  - test: "q8 re-ask (founder decision): the founder chose q8-288 ('a T1 BTC row, basis null, prints the muted account-equity line') on the premise that 289-11 prints it"
    expected: "Founder either confirms the shipped behaviour (a null basis prints NO basis line, per the 2026-12-20 SF-02 amendment: null reads as 'not recorded', never as account equity) or rules that the muted account-equity line is to be printed for a null-basis BTC terminal, which then needs a small code change"
    why_human: "The ruling as worded is NOT applied. Plan 289-13 flagged it (SUMMARY Deviation 1) and kept the SF-02 behaviour. Only the founder can say which wins; printing 'Counted as account equity' for an unrecorded basis would contradict the SF-02 rule."
  - test: "q2-backend follow-up (founder or orchestrator: book it): the compose must write the day on a nonpositive key_omissions entry so S3 can print 288's no-capital line verbatim"
    expected: "A phase or plan is booked through /gsd-phase. Until it ships, a key left out of AUM with reason 'nonpositive' prints NO S3 line (S3_AWAITING_RULING.omission = ['nonpositive'], pinned and enumerated by NotInAumList.test.tsx)"
    why_human: "Not built, and no ROADMAP or TODOS entry carries it (grep of .planning/ROADMAP.md and TODOS.md for q2-backend finds nothing). It is a founder-ruled deferral, so it is not scored as a gap, but it is a hole in SC-3's 'each with its reason' for the one reason class 'nonpositive' (an account whose equity is zero or negative)."
---

# Phase 289: BOOKAUM Verification Report

**Phase Goal:** The allocator sees one AUM figure on My allocation, equal to the book equity curve's last point: the sum of each key's account equity in USD (balance plus unrealised PnL once, never a derivative notional, P-3). The per-key breakdown comes from the same compose run, with the sum asserted before the write. Holdings become exposure only; `bookEquityUsd` stops standing as AUM. Per-venue equity fields named (MT5 equity, OKX totalEq, Bybit totalEquity). Compose ships before the TS reader. Built to the 288 UI-SPEC.
**Verified:** 2026-12-21 at HEAD `19c546cd0` (branch `phase-289-bookaum`; backend PR #1555 merge `a57be48e5` is an ancestor of HEAD)
**Status:** human_needed
**Re-verification:** No, initial verification.

The backend half (plans 01-04) is on main. The UI half (plans 05-13) is on this branch, unshipped, and held under P-12 and the 155.2 freeze (BAUM-04 and the AUM headline move displayed MT5 figures). Nothing here was pushed or modified; only this report was written.

## Goal Achievement: success criteria

| # | Success criterion | Status | Evidence (file:symbol) |
|---|---|---|---|
| SC-1 | One AUM figure = curve's last point, stamped with compose `computed_at` and each key's priced-through, no holdings or exposure sum | VERIFIED (code); deployed read human | `src/lib/aum-breakdown.ts:allocationAum` returns `{usd: last.value, asOfDay: last.date}` of the accepted curve only when `state === "ready"`. `AllocationDashboardV2.tsx` `aum = useMemo(allocationAum(equityHistoryState, equityDailyPoints))`; `GlancePanel.tsx:AumRow` prints `As of {asOfDay} · computed {derivedCurveComputedAt}` (not `last_sync_at`); per-key priced-through is `KeyTerminal.pricedThrough`, printed by `AumByStrategyTable`. `src/__tests__/aum-source-census.test.ts` (run: green) pins that no AUM source reads the holdings sum; `bookEquityUsd` is deleted (`git grep` outside `.planning`: only doc/census mentions). |
| SC-2 | Each key = balance + unrealised PnL once, from the venue equity field; leveraged-perp oracle and no-double-count oracle | VERIFIED | Field per venue named in `services/aum_basis.py` (OKX `totalEq`, Bybit `totalEquity`, MT5 `equity`) and `services/exchange.py:fetch_account_equity_and_upnl_usd`. `tests/test_aum_venue_oracles.py`: `test_oracle_leveraged_perp_aum_equals_equity` and `test_oracle_no_double_count` are parametrised over OKX, Bybit, MT5 and run through the real venue reads and the derive epilogue (planted `notionalUsd`/`positionValue`); `test_holdings_never_reach_the_composed_book`. I ran `pytest tests/test_aum_venue_oracles.py tests/test_allocator_equity_terminals.py -q`: **55 passed**. |
| SC-3 | Per-key breakdown sums exactly to AUM, has a row for a key with no holdings rows; departed and excluded keys in a separate "Not in AUM" list with reason; reads as the UI-SPEC lays out | VERIFIED with one founder-accepted interim | Sum is asserted in `allocator_equity_compose.py:compose_allocator_equity` (`key_terminals` built from `alloc.last_day_levels`, `math.isclose(fsum(levels), curve_rows[-1]["equity_usd"])`, else `NavReconstructionError` carrying counts only, so no row is written). Rows are built from terminals, not holdings: `aum-breakdown.ts:buildStrategyRows`; `test_allocator_equity_terminals.py` (terminals sum to the curve for rotated-out, hole, carried, native, no-capital, failing-exit shapes). Separate list: `NotInAumList.tsx` with `readKeyOmissions` in `queries.ts`, mounted in `AllocationDashboardV2.tsx`; one line per key, a key in S2 has no S3 line (`inAumKeyIds`). Seeded reflow and axe lane on a one-strategy and a several-strategy book: 21/21 (289-07 SUMMARY). **Interim:** a key omitted for reason `nonpositive` prints no S3 line (see human item 4). |
| SC-4 | Profile -> Exchanges balance agrees with the key's book contribution and carries its date; MT5 key-list research reading re-measured first; unrealised-PnL-read-failed key shows its basis by name | VERIFIED (code); live re-measure human | `AllocatorExchangeManager.tsx:balanceSegment` prints `Balance {terminal.levelUsd} · as of {readingDay}` for a USD-family key that holds a terminal (same figure as S2 Capital), `Balance —` for a live key off the trusted book (q4-dash, SR4-M1 fixed by `offBookEligible`); `aumBasisLine` prints the account-equity or wallet-only sentence naming the day (wallet-only amber). Research re-measure on PROD 2026-12-20 recorded in `289-CONTEXT.md` (FIND-01 and FIND-02 reproduce). `AllocatorExchangeManager.aum-terminal.test.tsx` green. Native BTC keys keep the shipped "native · approx USD at close" segment and, with a null basis, no basis line (see human item 3). |
| SC-5 | PROOF-01: gates RED on neutered copy with named arm, cp back, cmp, GREEN, recorded verbatim in each SUMMARY | VERIFIED | Every SUMMARY that adds a gate carries a neuter table or verbatim RED/GREEN blocks with `cp` + `cmp`: 01 (N1-A..G; N1-C is recorded as vacuous and replaced by effective N1-C'), 02 (N2-A..F), 03 (six neuters), 04, 05, 06, 07 (N7-A and N7-B verbatim, plus the Bybit badge RED/GREEN pair, 21/21), 08 (Tracer, N8-A..F), 09, 10, 11, 12 (4 neuters, `CMP*-OK`), 13 (Tasks 2, 3, 4: neuters N1..N8 etc., `restored*`), and the review-fix rounds (`289-REVIEW-FIX.md`, `289-REVIEW-UIPR-FIX.md` rounds 1-4). Plans 01, 02 and 08 do not list `PROOF-01` in `requirements-completed` frontmatter although the records exist (bookkeeping only). |

**Score:** 5/5 criteria met in code. Behaviour-dependent truths all have a behavioural test that I ran (terminal-sum raise, sum-to-curve, oracles, S3 membership proofs); `behavior_unverified: 0`.

## Gates I ran myself

| Gate | Command | Result |
|---|---|---|
| AUM readers, census, S2, glance | `npx vitest run src/lib/aum-breakdown.test.ts src/__tests__/aum-source-census.test.ts ".../AumByStrategyTable.test.tsx" ".../GlancePanel.test.tsx" --testTimeout=90000` | 4 files, 119 tests passed |
| S9, S3, literal pin, copy gates | `npx vitest run src/components/exchanges/AllocatorExchangeManager.aum-terminal.test.tsx ".../NotInAumList.test.tsx" src/__tests__/degrade-warning-scan.test.ts src/__tests__/copy-census.test.ts --testTimeout=90000` | 4 files, 128 tests passed (a mistyped `src/lib/aum-breakdown-literal-pin.test.ts` path matched nothing; the pin lives at `src/__tests__/aum-breakdown-literal-pin.test.ts`) |
| Literal pin (Python vs TS constants) | `npx vitest run src/__tests__/aum-breakdown-literal-pin.test.ts --testTimeout=90000` | 1 file, 8 tests passed |
| Venue oracles and terminals | `cd analytics-service && python3 -m pytest tests/test_aum_venue_oracles.py tests/test_allocator_equity_terminals.py -q` | 55 passed |
| Types | `npx tsc --noEmit -p .` | exit 0, no output |
| Not run by me | e2e seeded lane (needs Docker local stack) | taken from the 289-07 SUMMARY record: 21/21 after the Bybit badge fix; not independently re-run |

## Required artifacts and key links

| Artifact / link | Status | Details |
|---|---|---|
| `compose_allocator_equity` -> `payload["key_terminals"]`, `["key_omissions"]` | WIRED | Present on every payload; sum asserted before return. |
| `job_worker` anchor epilogue -> `key_inputs` basis/reading_day -> `aum_basis.py` -> terminal | WIRED | Arm derived once from the final `_anchor_mark` (N2-A, N2-B). |
| MT5 `credit` stored in the holdings `raw_payload` (`allocator_positions.py`) | WIRED, read by nothing | Matches the founder ruling (287 Q1). |
| `readKeyTerminals` / `readKeyOmissions` (`queries.ts`, `aum-breakdown.ts`) -> `AllocationDashboardV2` -> GlancePanel, AumByStrategyTable, NotInAumList | WIRED | Whole-list-or-null reader (WR-01). |
| Profile S9 -> `readOwnKeyTerminals` -> `balanceSegment` / `aumBasisLine` | WIRED | Gated on the trusted book ready (WR-03). |
| Re-pointed rows G1, G2, G4, G5 (Glance Strategies cell, Positions header, dust rule, AddAllocationFlow share line) | WIRED | Plans 05, 09, 10; census forbids `bookEquityUsd` as an AUM source. |

## Anti-patterns and data flow

No TBD/FIXME/XXX debt marker check was needed beyond the review rounds; `289-REVIEW.md` status clean and `289-REVIEW-FIX.md` all_fixed (backend), `289-REVIEW-UIPR.md` status clean after round 4 (SR4-M1 fixed in `c5a53f092`, with a verbatim PROOF-01 record). Data flow: the AUM figure and the S2/S3/S9 rows trace to the stored `allocator_equity_derived` payload written by the compose, not to holdings or `api_keys` balances (except the shipped native-BTC segment and the shipped fallback while the book is not ready, both intended).

## Known open items, classified (not fixed)

1. **q8-288 unapplied (human item 3).** Founder chose "a T1 BTC row (basis null) prints the muted account-equity line". 289-11 prints nothing for a null basis by the 2026-12-20 SF-02 amendment, and 289-13 deliberately left it (SUMMARY Deviation 1). WARNING: needs a founder re-ask. Not a code gap against any success criterion.
2. **q2-backend not built and not booked (human item 4).** Interim: `nonpositive` omissions have no S3 line. WARNING. Recommend booking through `/gsd-phase` so the ruled follow-up has an owner.
3. **SC-4 live PROD re-measure and founder UAT need the deployed build (human items 1, 2).** The build is held under P-12 until 155.2 passes.
4. **`src/lib/upstash-ratelimit.pin.test.ts` 4 arms fail locally** (installed `@upstash/ratelimit` 2.0.8 vs `^2.2.4`). Environmental, pre-existing, also fails on main locally; logged in `deferred-items.md`. Not a phase defect; I did not run it.

## Bookkeeping notes (not gaps)

- `.planning/ROADMAP.md` still shows plans 12 and 13 as `[ ]` and "11/13 plans executed", although both SUMMARYs exist with `status: complete`. Update when the phase closes (hand edit, then `git diff`).
- Plans 01, 02 and 08 SUMMARY frontmatter omit `PROOF-01` from `requirements-completed`; their bodies carry the records.
- The UI half is unshipped. Backend is on main via #1555 (deployed or awaiting Railway). Per P-12 the UI PR must not merge until Phase 155.2 passes.

## Gaps Summary

No code gaps against the five success criteria. The phase is not `passed` because (a) the SC-4 live re-measure and founder UAT need the deployed build, which is held until 155.2, and (b) two founder items are open: the unapplied q8 ruling and the unbooked q2-backend follow-up.

## Records update 2026-12-21 (after this report; status unchanged)

- Human item 3 (q8) is answered. The founder re-ruled q8 on 2026-12-21: "No line when null (Recommended)". A T1 BTC row whose AUM basis is null prints no basis line, which is what 289-11 and PR #1564 already do (289-CONTEXT.md, "Founder rulings 2026-12-21"). No code change follows.
- Human item 4 (q2-backend) is booked as Phase 302 NOCAPDAY, which depends on 289. The interim (a `nonpositive` omission has no S3 line) stands until 302 ships.
- Still open, so the status stays `human_needed`: the SC-4 live re-measure and the founder UAT, both on the deployed UI build, which is held under P-12 until 155.2 passes.

## Records update 2026-12-24 (status unchanged)

- **The UI half is live.** The 155.2 hold was lifted, #1564 was refreshed onto main and merged as v0.133.162.148 (`d24687ba1`); Vercel reported it deployed the same day.
- **Human item 1 (SC-4 live re-measure) passed on the stored data,** 2026-12-24 after the deploy, read-only, marker query first, for the founder's six allocations with his approval. Nine of eleven MT5 keys hold a terminal, all with basis `account_equity` and the same reading day, so the deployed code prints that terminal as the key's balance. A BTC account prints its native balance, whose dollar value equals its terminal. The two keys without a terminal are not in AUM and print a dash. In every allocation with MT5 keys the terminals of all keys add up to the AUM to the cent. FIND-01 and FIND-02 no longer reproduce in the data. The rendered page was not read.
- Human items 3 (q8) and 4 (q2-backend, now Phase 302) were already answered.
- **Still open, so the status stays `human_needed`:** human item 2, the founder's look at My allocation and Profile → Exchanges on the live page.

---

_Verified: 2026-12-21_
_Verifier: Claude (gsd-verifier)_
