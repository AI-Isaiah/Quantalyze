---
phase: 287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su
verified: 2026-12-20T00:00:00Z
status: passed
score: 4/4 success criteria verified
verified_at_sha: 14d85dca2560e9dd41b516a4a36d130053de39c6
behavior_unverified: 0
overrides_applied: 0
drift_subjects:
  - .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-BASELINE.md
  - .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-BASE03.md
  - .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-FINDINGS.md
  - .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-CAPTURE-MANIFEST.md
  - .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-CAPTURE-PROTOCOL.md
  - .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-CHECKS.mjs
---

# Phase 287: BOOKBASELINE Verification Report

**Phase Goal:** Before any v1.25 fix merges, the founder's real book is measured on every surface against each venue's own reading, so every later fix is judged against real numbers. Records only; fixes nothing.
**Verified:** 2026-12-20, at the HEAD sha above (branch `records/287-bookbaseline`)
**Status:** passed
**Re-verification:** No, initial verification

This verifier did not read PROD, open a browser, run supabase or psql, or open the capture's names file. It ran the phase's own checks script against the sealed capture and read the tracked records.

## Binding wording applied

P-2's 2026-12-20 note in `REQUIREMENTS.md`, quoted exactly: "the baseline (BASE-02) is run by an agent alone, against what each venue last reported to the service; the founder adds no keys and makes no venue check for it, since the PROD books already hold OKX, Bybit and MT5 (USD and BTC) keys."

The ROADMAP Phase 287 section carries two DEVIATION notes. The first supersedes the "added through Profile -> Exchanges" wording of the goal and criterion 1, so criterion 1 is judged on keys the PROD books already hold. The 409 `KEY_VENUE_ALREADY_CONNECTED` answer and a new key's overnight arrival are recorded as unexercised and not claimed. The second note limits MT5 broker-report credit to aggregate counts of reports in tracked text. No finding below rests on a key added or a founder venue check.

## Records-only scope

`git diff --name-only cb1825722...HEAD` lists 25 paths, every one under `.planning/`: `.planning/ROADMAP.md` plus 24 files in the phase directory (CONTEXT, DISCUSSION-LOG, RESEARCH, VALIDATION, plans 01-07 with their SUMMARYs, and the six deliverables). No source, test, migration or workflow path. The ROADMAP diff touches only the Phase 287 section (the two DEVIATION notes, `Plans: 7 plans`, the plan list). STATE.md, REQUIREMENTS.md and state.json are not in the diff.

## Success criteria

| # | Criterion | Verdict | Evidence |
|---|---|---|---|
| 1 | Book holds OKX, Bybit, MT5 (USD plus a BTC or EUR account), several strategies (BASE-01), judged on keys already held per P-2 | VERIFIED | 287-BASELINE.md Part A verdict table: OKX 5 live keys, Bybit 1, MT5 USD 8, MT5 BTC 2; no EUR account on PROD (0 of 30 keys, recorded, "where one exists" is met by BTC); no Binance key; Deribit 9 held, out of scope per P-13. Screen book holds 8 live keys, 7 backing a strategy. All counts are cell-cited to the census and roster stems and pass checks 1 and 2. The unexercised 409 and overnight-arrival items are stated, not claimed. |
| 2 | Dated reconciliation table before any fix: key-list balance, AUM / Allocation equity, Holdings, Overview performance, `#risk`, factsheet, per key and per book, beside the venue's reading, each bound to its source column and `computed_at` (BASE-02) | VERIFIED | 287-BASELINE.md Parts 0, A, B1, B2, C, D. Part B1 has key-list balance and holdings per key. Part B2 has the venue's last reading as stored, mark and anchor per key. Part C has the six books (curve last point, anchors, Allocation equity, trust verdict, `computed_at`). Part D has the screen book per surface with a bound source column and read time. Capture sealed 2026-12-20T04:03:34Z to 04:24:07Z at head cb1825722, with "v1.25 fix merges before the capture: none". Bracket witnesses byte-identical (36 rows each), 0 retakes, moved books none. Venue column is honestly titled "venue's last reading as stored". Factsheet and risk tiles for the screen book read unrendered because that book is untrustworthy and the Overview reads rebuilding; that is recorded as what the surface shows, with its cause. The five non-screen books are DB-only, as CONTEXT decided. |
| 3 | MT5 broker credit per key, funded wallets per venue, identity stamping; nonzero credit raises F-9 (BASE-03) | VERIFIED | 287-BASE03.md Part 1 (per-key credit verdict from stored readings, 11 MT5 keys; 7 have equal-days, 4 read "not measurable from stored readings"), Part 2 (unseen wallets per OKX and Bybit key), Part 3 (stamp order per book and venue, with the unique-index guard in Limits). Broker reports appear only as aggregate counts: 3 read, 3 zero, 0 nonzero, per the privacy DEVIATION. No nonzero credit from any source, so F-9 is correctly not raised (287-FINDINGS.md). A founder question Q1 (store the credit field) is raised for the 4 unmeasurable keys, with a recommendation. |
| 4 | PROOF-01 (V-2): a change made in this phase carries a gate that goes RED on a neutered copy with its named arm first, restored and GREEN, recorded verbatim | VERIFIED | The one change made rather than recorded is 287-CHECKS.mjs. `--self-test` exits 0 with 105/105 arms biting. 287-02-SUMMARY.md records RED commits (683447f9a, 081e7cb45) before GREEN commits (1d5081c4e, 57c8f5dfb). 287-FINDINGS.md "Negative control" records four mutations on a scratch copy with the real file never touched (byte backup and `cmp` identical). This verifier independently repeated one mutation (a key-list balance digit changed on a scratch copy): check 2 exited 1 with `value-mismatch` naming that column and cell, and the real file was byte-identical afterwards. Founder and venue readings are recorded as dated records, not gates. |

## Checks run by the verifier

Run from the phase worktree root with the capture exported as `CAPDIR=<capture-dir>`, the sealed capture of 2026-12-20.

```text
$ node <checks> --require-capture all          exit 0
check 1: PASS (cells 1207, files 2)
check 2: PASS (citations 1437, resolved 1437)
check 3: PASS (read-time cells 259)
check 4: PASS (books 6)
check 5: PASS (books 6, moved 0)
check 6: PASS (files 24)
check 7: PASS (files 24, deliverables 12)
  - 7b paths changed by non-release commits since the merge base: 25
  - 7b paths changed by 287 plan commits: 13
$ node <checks> --self-test                    exit 0
self-test: 105/105 arms bite
```

Check 7 also prints 15 `REVIEW ... digit-run` lines. I read them: they are `tokens: 50000` and `raw_tokens: 50000` frontmatter lines in the seven PLAN files and one 50000-character figure in RESEARCH.md line 313. None is an identifier.

The mutation repeat, `<checks> --require-capture --files <scratch>/287-BASELINE.md 2`, exit 1:

```text
check 2: FAIL (citations 1030, resolved 1030), 1 problem(s)
  - <scratch>/287-BASELINE.md:109 value-mismatch: column "Key-list balance, DB (USD)" does not reproduce [c:roster#id-4-OKX-1.account_balance_usdt] (<capture-dir>/raw/roster.json)
```

## Privacy spot-check (public repo)

Run over every tracked file in the phase directory:

- UUID shape: 0 hits. Email shape: 0 hits. Absolute home or user paths: 0 hits.
- `ACCOUNT-` appears only in RESEARCH.md and 287-01-PLAN.md, as the rule text and the lint pattern itself, never a symbol value.
- 5-plus digit runs in the six deliverables are decimals (BTC and USDT amounts) and hex fragments of sha256 digests in the manifest. No bare login-shaped run. The only other 5-plus digit runs are the checks script's own synthetic self-test fixtures.
- Parity account names MM2, MM3 and FX-AI_V: absent from all six deliverables, SUMMARYs and FINDINGS. They occur only in CONTEXT, RESEARCH and 287-01-PLAN.md as the prohibition and its lint pattern. They are never tied to a key label or an amount.
- Key-name screening: check 7 (whole-token names scan) passes against the sealed names file, which this verifier did not open. The manifest reports a count of 5 collisions, count only.
- Broker-report evidence is aggregate only (3 / 3 / 0), with reports labelled r1 to r3 and no key mapping. The per-key broker verdicts are not in tracked text.
- The capture directory is gitignored in the main checkout (`.gitignore` rule for `/.mt5-parity/`) and untracked.

## Required artifacts

| Artifact | Status | Details |
|---|---|---|
| 287-BASELINE.md | VERIFIED | 226 lines, Parts 0, A, B1, B2, C, D, 1,030 cited cells reproduced from the capture |
| 287-BASE03.md | VERIFIED | 116 lines, Parts 1, 2, 3, broker aggregate, venue documents with fetch times, Limits |
| 287-FINDINGS.md | VERIFIED | 15 findings routed to owners 289, 291 to 295 and 298, founder questions, nine hypothesis verdicts, checks recorded verbatim |
| 287-CAPTURE-MANIFEST.md | VERIFIED | Seals the capture; check 6 recomputes its row counts and sha256 values (24 files) |
| 287-CAPTURE-PROTOCOL.md | VERIFIED | 1,213 lines, contract half and operational half |
| 287-CHECKS.mjs | VERIFIED | 1,640 lines, seven checks, 105 self-test arms, runs green |

## Warnings and notes (none block the phase)

- The checks need the untracked capture. They cannot run in CI or on another machine, and the capture is a local gitignored directory until the founder has read it. This follows the CONTEXT privacy decision, and the manifest's sha256 and row counts are what bind the tracked tables to it. Keep the capture until the founder has read it.
- The identification of the derive job that timed out on the capture night (Part 0) is marked `[ASSUMED]` in the table, because the stored `error_kind` is null on every row. The table says so.
- MT5 credit "not measurable from stored readings" for 4 keys, and unseen OKX and Bybit funding wallets for 10 keys, are limits honestly recorded, not zeros. Both are routed to 289 and raised as Q1.
- 287-FINDINGS.md routes two causes with no owner phase (the `out_of_window_flow` cause of the screen book's untrustworthy verdict, and the Bybit `uta_wallet_mismatch` mark refusal) to the orchestrator for booking through `/gsd-phase`. That is a hand-off, not a gap in this phase.
- ROADMAP Phase 287 plan checkboxes are still `[ ]` and the Progress state is not advanced. Closing the phase (`phase complete`) is the orchestrator's step.
- Four OKX keys across four books read the same stored amounts. FINDINGS records this as an intended shared account, not a defect.

## Gaps Summary

None. All four success criteria hold under P-2's 2026-12-20 note and the two binding DEVIATIONs. Both checks commands exit 0 and an independent negative control bites.

---

_Verified: 2026-12-20_
_Verifier: Claude (gsd-verifier)_
