# Phase 287 — findings from the baseline

Capture day: 2026-12-20. The capture window ran from 2026-12-20T04:03:34Z to 2026-12-20T04:24:07Z, taken before any v1.25 fix merged (287-CAPTURE-MANIFEST.md).

Each finding is a measured disagreement in the tables, routed to the phase that owns its fix. Nothing here fixes anything. A figure below is a figure the tables hold, written as the cell holds it. A reading here is a record of that day's before-picture, never proof that a fix works.

## Findings

Class: `defect` (a stored or rendered figure disagrees with another stored figure), `freshness` (a stale stored reading stands in for a current one), `unit` (a unit or currency disagrees), `limit` (a reading no stored source holds). Owner names are the ROADMAP's. Where the fix must be re-measured on the deployed build, 298 BOOKUAT stands beside the owner.

| Item | Finding | Evidence | Owner phase | Class |
|---|---|---|---|---|
| FIND-01 | The key-list balance is above the stored MT5 equity on all six MT5 USD keys that carry a key-list value: $61,234 against $23,086 for id-7-MT5-2, $250,000 against $0 for id-7-MT5-3, $27,700 against $14,282 for id-17-MT5-1, $134,603 against $84,652 for id-17-MT5-3, $141,101 against $4,817 for id-23-MT5-1 and $101,544 against $4,847 for id-23-MT5-3; the screen book's key list prints its two stored values. | 287-BASELINE.md Part B1 · id-7-MT5-2 · Key-list balance, DB (USD); 287-BASELINE.md Part B1 · id-7-MT5-3 · Key-list balance, DB (USD); 287-BASELINE.md Part B1 · id-17-MT5-1 · Key-list balance, DB (USD); 287-BASELINE.md Part B1 · id-17-MT5-3 · Key-list balance, DB (USD); 287-BASELINE.md Part B1 · id-23-MT5-1 · Key-list balance, DB (USD); 287-BASELINE.md Part B1 · id-23-MT5-3 · Key-list balance, DB (USD); 287-BASELINE.md Part B2 · id-7-MT5-2 · Venue's last reading as stored; 287-BASELINE.md Part B2 · id-7-MT5-3 · Venue's last reading as stored; 287-BASELINE.md Part B2 · id-17-MT5-1 · Venue's last reading as stored; 287-BASELINE.md Part B2 · id-17-MT5-3 · Venue's last reading as stored; 287-BASELINE.md Part B2 · id-23-MT5-1 · Venue's last reading as stored; 287-BASELINE.md Part B2 · id-23-MT5-3 · Venue's last reading as stored; 287-BASELINE.md Part D · Key list · id-17-MT5-1 · Screen text; 287-BASELINE.md Part D · Key list · id-17-MT5-3 · Screen text | 289 BOOKAUM (BAUM-04, the key-list balance); 298 BOOKUAT | defect |
| FIND-02 | The key list carries no balance for keys whose stored reading holds an equity: id-7-MT5-1 (stored equity $4,817, backs a strategy), id-17-MT5-4 (stored equity $23,086, no writer) and id-7-OKX-2 (stored totalEq $93,284), and, recorded only as out of scope per P-13, the three id-17 Deribit keys, whose screen text reads Balance —. | 287-BASELINE.md Part B1 · id-7-MT5-1 · Key-list balance, DB (USD); 287-BASELINE.md Part B2 · id-7-MT5-1 · Venue's last reading as stored; 287-BASELINE.md Part B1 · id-17-MT5-4 · Key-list screen; 287-BASELINE.md Part B2 · id-17-MT5-4 · Venue's last reading as stored; 287-BASELINE.md Part B1 · id-7-OKX-2 · Key-list balance, DB (USD); 287-BASELINE.md Part B2 · id-7-OKX-2 · Venue's last reading as stored; 287-BASELINE.md Part D · Key list · id-17-DERIBIT-1 · Screen text; 287-BASELINE.md Part D · Key list · id-17-DERIBIT-2 · Screen text; 287-BASELINE.md Part D · Key list · id-17-DERIBIT-3 · Screen text | 289 BOOKAUM (BAUM-04, the key-list balance); 298 BOOKUAT | defect |
| FIND-03 | The id-17 Bybit key's key-list balance, $29,551, equals none of its stored USDT coin value of $27,596, its holdings contribution of $147,927 and its anchor of $167,671. | 287-BASELINE.md Part B1 · id-17-BYBIT-1 · Key-list balance, DB (USD); 287-BASELINE.md Part B1 · id-17-BYBIT-1 · Holdings contribution (USD); 287-BASELINE.md Part B2 · id-17-BYBIT-1 · Venue's last reading as stored; 287-BASELINE.md Part B2 · id-17-BYBIT-1 · anchor_usd (USD); 287-BASELINE.md Part D · Key list · id-17-BYBIT-1 · Screen text | 289 BOOKAUM (BAUM-04, the key-list balance); 298 BOOKUAT | defect |
| FIND-04 | The id-17 Bybit key's anchor, $167,671, is an older stored mark read 2026-11-30T00:16:29Z (arm 2, mark refused with uta_wallet_mismatch), $19,744 above its holdings contribution of $147,927 read 2026-12-20T01:09:56Z, and its book carries stale_mark_carry among its degrade reasons. | 287-BASELINE.md Part B2 · id-17-BYBIT-1 · Anchor basis; 287-BASELINE.md Part B2 · id-17-BYBIT-1 · Anchor read time; 287-BASELINE.md Part B1 · id-17-BYBIT-1 · Holdings read time; 287-BASELINE.md Part C · id-17 · Trust verdict; 287-BASE03.md Part 2 · id-17-BYBIT-1 · Refusal or mode note | 289 BOOKAUM (BAUM-05, the basis shown by name); 298 BOOKUAT | freshness |
| FIND-05 | Four revoked Bybit keys, disconnected 2026-11-14T08:30:49Z, each still show a key-list balance of $234,407 with no date, while their stored per-coin USDT values, read on 2026-08-02 or 2026-08-06, are $242,652, $242,652, $257,276 and $242,733. | 287-BASELINE.md Part B1 · id-7-BYBIT-1 · Key-list balance read time; 287-BASELINE.md Part B1 · id-20-BYBIT-1 · Key-list balance, DB (USD); 287-BASELINE.md Part B1 · id-22-BYBIT-1 · Key-list balance, DB (USD); 287-BASELINE.md Part B1 · id-22-BYBIT-2 · Key-list balance, DB (USD); 287-BASELINE.md Part B2 · id-7-BYBIT-1 · Venue's last reading as stored; 287-BASELINE.md Part B2 · id-20-BYBIT-1 · Venue's last reading as stored; 287-BASELINE.md Part B2 · id-22-BYBIT-1 · Venue's last reading as stored; 287-BASELINE.md Part B2 · id-22-BYBIT-2 · Venue's last reading as stored; 287-BASELINE.md Part A · id-22-BYBIT-2 · State | 294 KEYREMOVAL (disconnected keys); 289 BOOKAUM (BAUM-04, the key-list balance carries its date) | freshness |
| FIND-06 | For the two books that hold revoked Bybit keys, the approximate Allocation equity, a raw sum of stored holdings rows that skips the app's rules, is $341,506 for id-20 and $604,744 for id-22 against curve last points of $93,192 and $93,171, because the revoked keys' holdings rows dated 2026-08-02 to 2026-08-06 ($248,081 for id-20-BYBIT-1, $263,180 and $248,147 for id-22-BYBIT-1 and id-22-BYBIT-2) are still stored; the app's own figure for these two books was not read. | 287-BASELINE.md Part C · id-20 · Allocation equity (USD); 287-BASELINE.md Part C · id-20 · Curve last point (USD); 287-BASELINE.md Part C · id-22 · Allocation equity (USD); 287-BASELINE.md Part C · id-22 · Curve last point (USD); 287-BASELINE.md Part B1 · id-20-BYBIT-1 · Holdings contribution (USD); 287-BASELINE.md Part B1 · id-22-BYBIT-1 · Holdings contribution (USD); 287-BASELINE.md Part B1 · id-22-BYBIT-2 · Holdings contribution (USD); 287-BASELINE.md Part A · id-22-BYBIT-1 · id stamped | 292 KEYHOLDINGS (EXPO-04, a departed key's rows leave holdings); 294 KEYREMOVAL; 295 COUNTONCE (two unstamped revoked keys in id-22); 298 BOOKUAT (the app's figure for id-20 and id-22 is read only there) | defect |
| FIND-07 | The two revoked Bybit keys id-20-BYBIT-1 and id-22-BYBIT-1 keep stored anchors of $293,440 and $293,262 from 2026-07-20, $50,788 and $35,986 above their stored per-coin values, and neither is counted in its book's curve. | 287-BASELINE.md Part B2 · id-20-BYBIT-1 · anchor_usd (USD); 287-BASELINE.md Part B2 · id-20-BYBIT-1 · Agreement; 287-BASELINE.md Part B2 · id-22-BYBIT-1 · anchor_usd (USD); 287-BASELINE.md Part B2 · id-22-BYBIT-1 · Agreement; 287-BASELINE.md Part B2 · id-20-BYBIT-1 · Counted in curve; 287-BASELINE.md Part B2 · id-22-BYBIT-1 · Counted in curve | 294 KEYREMOVAL (a disconnect recomputes the book) | freshness |
| FIND-08 | The screen book's curve last point is $926,434 against an Allocation equity of $270,107 on the Overview and on the Holdings tab, a gap of $656,327 that is $636,583 of Deribit anchors with no rows on the screen plus $19,744 of Bybit anchor above its holdings contribution. | 287-BASELINE.md Part C · id-17 · Curve last point (USD); 287-BASELINE.md Part C · id-17 · Allocation equity (USD); 287-BASELINE.md Part D · Holdings · positions-book-equity · Screen text; 287-BASELINE.md Part B2 · id-17-DERIBIT-2 · anchor_usd (USD); 287-BASELINE.md Part B2 · id-17-BYBIT-1 · anchor_usd (USD) | 289 BOOKAUM (BAUM-01, one AUM figure equal to the curve's last point); 298 BOOKUAT | defect |
| FIND-09 | In each of the three books that hold Deribit anchors, the key on Deribit with the largest anchor holds no stored holdings row, id-7-DERIBIT-2 at $635,969, id-17-DERIBIT-2 at $635,973 and id-23-DERIBIT-1 at $635,972, and the id-17 Holdings tab prints deribit_rows 0. | 287-BASELINE.md Part B2 · id-7-DERIBIT-2 · anchor_usd (USD); 287-BASELINE.md Part B1 · id-7-DERIBIT-2 · Holdings contribution (USD); 287-BASELINE.md Part B2 · id-17-DERIBIT-2 · anchor_usd (USD); 287-BASELINE.md Part B1 · id-17-DERIBIT-2 · Holdings contribution (USD); 287-BASELINE.md Part B2 · id-23-DERIBIT-1 · anchor_usd (USD); 287-BASELINE.md Part B1 · id-23-DERIBIT-1 · Holdings contribution (USD); 287-BASELINE.md Part D · Holdings · rows · Screen text | 289 BOOKAUM (BAUM-03, a breakdown row for a key with no holdings rows); Deribit holdings themselves are out of scope per P-13 | limit |
| FIND-10 | The Overview glance prints -85.02% under YTD TWR and -92.77% under Max DD 12m, blended over the stored daily returns of the 8 keys of id-17 from 2023-06-28 to 2026-12-19 (1,271 calendar days, read through a 730-day window), with no year-to-date or 12-month slice. | 287-BASELINE.md Part D · Overview · glance-ytd · Screen text (book id-17); 287-BASELINE.md Part D · Overview · glance-ytd · Stored value (book id-17); 287-BASELINE.md Part D · Overview · glance-maxdd · Screen text (book id-17); 287-BASELINE.md Part D · Overview · glance-maxdd · Stored value (book id-17) | 293 BOOKPERF (PERF-01, one performance series); 298 BOOKUAT | defect |
| FIND-11 | The glance prints -85.02%, -0.43 and -92.77% for id-17 while that book is untrustworthy (is_trustworthy false), the Overview state reads rebuilding, and the equity curve, the factsheet figures and every Risk tile are unrendered. | 287-BASELINE.md Part C · id-17 · Trust verdict; 287-BASELINE.md Part D · Overview · state · Screen text (book id-17); 287-BASELINE.md Part D · Overview · glance-sharpe · Screen text (book id-17); 287-BASELINE.md Part D · Overview · factsheet-kpis · Screen text (book id-17); 287-BASELINE.md Part D · Risk · risk-state · Screen text (book id-17) | 293 BOOKPERF (PERF-01, the glance reads the composed series); 298 BOOKUAT; the cause of the verdict has no owner phase, see Deferred items routed | defect |
| FIND-12 | The roster holds a null unit for id-23-MT5-2 while its stored venue reading names currency USD, equity $0 and balance $0. | 287-BASELINE.md Part A · id-23-MT5-2 · Unit; 287-BASELINE.md Part B2 · id-23-MT5-2 · Venue's last reading as stored | 291 FXCONVERT (FX-02, every account counts in USD by its unit) | unit |
| FIND-13 | No stored reading holds the MT5 credit field, and four of the 11 MT5 keys, id-7-MT5-2, id-17-MT5-1, id-17-MT5-3 and id-17-MT5-4, read not measurable from stored readings, because no stored day has their equity equal to their balance. | 287-BASE03.md Part 1 · id-7-MT5-2 · Credit verdict; 287-BASE03.md Part 1 · id-17-MT5-1 · Credit verdict; 287-BASE03.md Part 1 · id-17-MT5-3 · Credit verdict; 287-BASE03.md Part 1 · id-17-MT5-4 · Credit verdict; 287-BASE03.md Part 1 aggregate · MT5 keys · Value | 289 BOOKAUM (the deferred item, the credit field stored by the holdings poll); 298 BOOKUAT | limit |
| FIND-14 | For each of the 10 OKX and Bybit keys, the balance in the funding account or the FUND wallet reads not visible to any stored reading. | 287-BASE03.md Part 2 · id-4-OKX-1 · Balance in unseen wallets; 287-BASE03.md Part 2 · id-7-OKX-2 · Balance in unseen wallets; 287-BASE03.md Part 2 · id-17-BYBIT-1 · Balance in unseen wallets; 287-BASE03.md Part 2 · id-22-BYBIT-2 · Balance in unseen wallets | 289 BOOKAUM (the deferred item, the funding and FUND wallets read into stored data); 298 BOOKUAT | limit |
| FIND-15 | No Part 3 verdict can say a key was stamped before a second key on its venue, because a plain stamp is neither dated nor audited, and the four revoked Bybit keys read 0 of 1, 0 of 1 and 0 of 2 stamped while id-23-DERIBIT reads 2 of 3. | 287-BASE03.md Part 3 · id-7-BYBIT · Verdict; 287-BASE03.md Part 3 · id-20-BYBIT · id stamped; 287-BASE03.md Part 3 · id-22-BYBIT · id stamped; 287-BASE03.md Part 3 · id-23-DERIBIT · id stamped | 295 COUNTONCE (KEY-05, the end-to-end lifecycle test checks the stamp order); 298 BOOKUAT | limit |

### Residuals, recorded and not findings

- One OKX account reached through four books is intended (287-BASE03.md, Limits: one account under several owners' logins is intended), so it is not a defect. The OKX keys id-4-OKX-1, id-7-OKX-2, id-20-OKX-1 and id-22-OKX-1 each read the same stored BTC amount, 1.98134934 BTC, and the same USDT amount, 299.02360738 USDT, in four books. ROADMAP Phase 295 says keys on one account in different users' books each count in their own book. No key shares a login identity inside any book (287-BASELINE.md Part C, every Approximation notes cell).
- Stored MT5 readings also repeat across books: id-7-MT5-2 and id-17-MT5-4 both read equity $23,086 and balance $20,323, id-7-MT5-1 and id-23-MT5-1 both read $4,817, and id-17-MT5-2 and id-23-MT5-4 both read 0.00339403 BTC. The tables do not say whether these are one account each, and no finding rests on it.
- Every Part 3 verdict row names its limit. The 409 `KEY_VENUE_ALREADY_CONNECTED` answer was left unexercised (P-2's 2026-12-20 note), so the stamp order is read from stored ids and creation order only.
- The two MT5 BTC keys agree to $160 across key list, holdings, mark and anchor, and the screen book's key list prints the dated close text, so no disagreement is recorded for them.

## Founder questions

**F-9 (MT5 broker credit as capital) not raised.** No nonzero credit was measured from any source. The aggregate counts: 3 broker reports read, 3 read zero and 0 read nonzero (287-BASE03.md, Broker-report coverage (aggregate), each of the three Credit Facility lines reading 0.00 in Broker-report readings). The stored source: 7 of the 11 MT5 keys have a stored day where equity equals balance, and 4 do not (287-BASE03.md, Part 1 aggregate). The stored source is evidence about credit plus floating profit and rests on an assumption no vendor page states (RESEARCH A1), so it does not measure credit itself. Nothing is asked.

**Q1. Should the holdings poll store the MT5 credit field?** Four MT5 keys read not measurable from stored readings in 287-BASE03.md Part 1: id-7-MT5-2, id-17-MT5-1, id-17-MT5-3 and id-17-MT5-4. This question does not say which of them a broker report covers; the aggregate coverage is above.
- Option A: store the `account_info` credit field in the holdings poll's raw payload for every MT5 key, owned by 289 BOOKAUM. It is one field, it covers all 11 keys, and it removes the dependence on RESEARCH A1.
- Option B: store it only for the four keys above. It leaves the other seven resting on the A1 assumption.
- Option C: store nothing and keep reading credit from broker reports where the founder holds one. It leaves the four keys unmeasured and the finding open.
- Recommendation: Option A, because a one-field store is cheaper than keeping two sources apart, a stored credit does not depend on equity happening to equal balance on some day, and the credit field is the only reading that answers F-9 directly.
- **Founder ruling, 2026-12-20:** "Yes, store it (Recommended)". Option A is taken: Phase 289 BOOKAUM adds the MT5 `account_info` credit field to the stored MT5 reading for every MT5 key. The ruling is recorded in the ROADMAP Phase 289 section, and its requirement ids are unchanged.

**BASE-01 question not raised.** Every venue and unit is met on keys the book already holds: OKX 5 live keys, Bybit 1, MT5 USD 8 and MT5 BTC 2 (287-BASELINE.md Part A verdict table). No EUR account and no Binance key exists on PROD, which the table records and BASE-01's wording ("where one exists") allows. P-2's 2026-12-20 note removed this phase's founder session, so no key was added.

## Research hypotheses, confirmed or refuted

A verdict is for the part of the hypothesis the tables can measure. A part no cell measures is named in Evidence. A confirmed hypothesis that shows a disagreement is also a finding row, named in Evidence.

| Item | Hypothesis | Verdict | Evidence |
|---|---|---|---|
| H1 | Key-list balance for OKX and Bybit is the USDT coin total, for MT5 USD the last sync-arm equity, and has no writer for allocator-only keys. | refuted | The OKX part holds: id-4-OKX-1, id-20-OKX-1 and id-22-OKX-1 each read $299 and a USDT coin value of $299 (287-BASELINE.md Part B1 · id-4-OKX-1 · Key-list balance, DB (USD); 287-BASELINE.md Part B2 · id-4-OKX-1 · Venue's last reading as stored). The Bybit part fails: the four revoked keys read $234,407 against coin values of $242,652, $242,652, $257,276 and $242,733, and id-17-BYBIT-1 reads $29,551 against $27,596 (287-BASELINE.md Part B1 · id-17-BYBIT-1 · Key-list balance, DB (USD); 287-BASELINE.md Part B2 · id-17-BYBIT-1 · Venue's last reading as stored; FIND-03, FIND-05). The MT5 sync-arm equity is not stored, so that part is not measurable as phrased; the stored equity is below the key list on all six keys (287-BASELINE.md Part B1 · id-7-MT5-3 · Key-list balance, DB (USD); FIND-01). The no-writer part holds for id-7-OKX-2 and id-17-MT5-4, whose key lists are null (287-BASELINE.md Part B1 · id-7-OKX-2 · Key-list balance, DB (USD); FIND-02). |
| H2 | "Allocation equity" includes departed and disconnected keys' last rows and excludes Deribit spot. | not measurable | The screen book id-17 holds no departed key, and its Deribit keys hold 0 spot rows, so nothing is excluded to observe (287-BASELINE.md Part B1 · id-17-DERIBIT-1 · Holdings rows). For the other books the table holds only the approximate raw-row sum, not the app's figure (287-BASELINE.md Part C · id-20 · Allocation equity (USD); FIND-06). |
| H3 | A BTC MT5 key has unpriced-day handling and the dated "≈ $x at <date> close" text. | not measurable | The dated text agrees with the stored close day, 2026-12-19, so no disagreement is recorded (287-BASELINE.md Part B1 · id-17-MT5-2 · Key-list screen; 287-BASELINE.md Part B2 · id-17-MT5-2 · Mark nav_usd (USD)). No cell records an unpriced day, so the unpriced-day handling is not measured. |
| H4 | The glance labels "YTD" and "12m" describe a union-of-days span, and the Sharpe gate rests on the span in days (90 and 365), not on an observation count. | confirmed | The labels describe neither the stored span nor the 730-day window (287-BASELINE.md Part D · Overview · glance-ytd · Stored value (book id-17); 287-BASELINE.md Part D · Overview · glance-maxdd · Stored value (book id-17)). The Sharpe gate reads full from the calendar span, 1,271 days against 365 (287-BASELINE.md Part D · Overview · glance-sharpe · Stored value (book id-17)). Whether the gate uses days and not an observation count is a code fact, not a cell. Also a finding row: FIND-10. |
| H5 | An untrustworthy book prints no curve, no factsheet and no risk figures while the glance and Holdings print. | confirmed | id-17 is untrustworthy, the Overview reads rebuilding, the curve provenance, factsheet cells and Risk tiles are unrendered, and the glance and Holdings print (287-BASELINE.md Part C · id-17 · Trust verdict; 287-BASELINE.md Part D · Overview · state · Screen text (book id-17); 287-BASELINE.md Part D · Holdings · positions-book-equity · Screen text). Also a finding row: FIND-11. The identity-pending half is not measured, because no identity degrade token stands in any book (287-BASE03.md Part 3 · id-17-MT5 · Identity degrade reasons). |
| H6 | The factsheet shows no computed time on the Overview. | not measurable | The factsheet cells of id-17 are all unrendered because the history state is rebuilding, so a trustworthy book's Overview was not read (287-BASELINE.md Part D · Overview · factsheet-computed-term · Screen text (book id-17); 287-BASELINE.md Part D · Overview · factsheet-range · Screen text (book id-17)). |
| H7 | No MT5 credit is stored, and no funding-wallet or FUND read exists. | confirmed | The stored credit is nowhere, and the 10 OKX and Bybit keys' unseen wallets read not visible to any stored reading (287-BASE03.md Part 1 aggregate · MT5 keys · Value; 287-BASE03.md Part 2 · id-17-BYBIT-1 · Balance in unseen wallets). Also finding rows: FIND-13 and FIND-14. |
| H8 | A NULL-identity key is its own account in `keyAccountOf`. | not measurable | The table counts keys sharing a login and does not emulate `keyAccountOf` (287-BASELINE.md Part C · id-22 · Approximation notes). The unstamped keys are the revoked Bybit keys and one disconnected key on Deribit (287-BASE03.md Part 3 · id-22-BYBIT · id stamped; FIND-15). |
| H9 | A disconnected key's rows still count in Allocation equity. | not measurable | The screen book holds no disconnected key. The raw-row sums for id-20 and id-22 include the revoked keys' August rows, and the app's own figure for those books was not read (287-BASELINE.md Part C · id-22 · Allocation equity (USD); FIND-06). |

## Deferred items routed (CONTEXT § Deferred Ideas)

- Reading the OKX funding account, the Bybit FUND wallet and the MT5 credit field into stored data: 289 BOOKAUM (FIND-13, FIND-14, Q1).
- The 409 check and a newly added key's overnight arrival: 295 COUNTONCE and 298 BOOKUAT. Recorded, not claimed (287-BASELINE.md Part A, the unexercised note).
- No owner among 289 to 299 for two causes, recorded for the orchestrator to book through `/gsd-phase`: the cause of id-17's untrustworthy verdict (`out_of_window_flow`, the one `_BLOCKING_REASONS` member present, 287-BASELINE.md Part C · id-17 · Trust verdict), and the cause of the Bybit mark refusal `uta_wallet_mismatch` (287-BASE03.md Part 2 · id-17-BYBIT-1 · Refusal or mode note). The ROADMAP and REQUIREMENTS name "rebuilding" only for P-9, a missing price or rate, and name neither token. 289 BOOKAUM shows the AUM basis by name when a read fails (BAUM-05), which does not remove either cause.

## Corrections to the research

- RESEARCH § 8 calls Phase 291 MIXEDUNITS. The ROADMAP name is FXCONVERT, and this file uses it.
- Corrections C1 to C9 the capture contradicts: none contradicted on a code reading. Four are sharpened or settled by the screen and the stored rows:
  - C4: the screen prints an em dash, `Balance —`, where the brief wrote "-" (287-BASELINE.md Part D · Key list · id-17-DERIBIT-1 · Screen text). A strategy-backed key can also read null: id-7-MT5-1 backs a strategy and its key list is null (287-BASELINE.md Part B1 · id-7-MT5-1 · Key-list balance, DB (USD)).
  - C5 and C6: all three anchor arms appear. Arm 1 on 21 keys, arm 2 on id-17-BYBIT-1 (older stored mark, refusal `uta_wallet_mismatch`), arm 3 on id-20-BYBIT-1 and id-22-BYBIT-1 (287-BASELINE.md Part B2 · id-17-BYBIT-1 · Anchor basis; 287-BASELINE.md Part B2 · id-20-BYBIT-1 · Anchor basis).
  - C9: the cause is now read and not inherited. id-17 is untrustworthy because `out_of_window_flow` is a `_BLOCKING_REASONS` member present, beside `stale_mark_carry` and `window_truncated`, which are not members (287-BASELINE.md Part C · id-17 · Trust verdict). The milestone research's named cause is not reproduced here.
  - C3: the open question stays open. The factsheet's own computed stamp was not rendered, because the screen book's history state is rebuilding (287-BASELINE.md Part D · Overview · factsheet-computed-term · Screen text (book id-17)).
  - C1, C2, C7 and C8 are not contradicted. C2 is confirmed by FIND-10. C7 is confirmed: the MQL5 page lists the four fields and states no formula (287-BASE03.md, Venue documents read, `mql5-account-double`).
- Plan-time text superseded by a later plan, left as history: 287-04-SUMMARY's discrepancy 3 says the id-17 Bybit key list is "the USDT coin figure only", and the cells do not bear it out, $29,551 against $27,596 (FIND-03). Its discrepancy 4 on the counting rule is superseded by 287-05-SUMMARY.
- Assumptions A1 to A6:
  - A1 not settled, no vendor quote found. The MQL5 `AccountInfoDouble` page states no formula; the MT5 help pages tried name Credit Facility and Equity without one (287-BASE03.md, Venue documents read, `mt5-equity-definition`, `not found`). The relation stays `[ASSUMED]` in BASE03.
  - A2 settled: the fetched OKX page names `GET /api/v5/asset/balances` as the funding account's Get balance (287-BASE03.md, Venue documents read, `okx-funding-balance`).
  - A3 and A4 stand unverified (287-BASE03.md, Limits).
  - A5 settled: the screen book is id-17, confirmed by the key-list roster counts, MT5 4, Deribit 3 and Bybit 1 (287-BASELINE.md Part 0).
  - A6 settled for the columns read: every query ran, and the one amendment is a read-form change for `bind-after`, not a query error (287-CAPTURE-PROTOCOL.md section 11).

## Checks run, recorded verbatim

Every command ran from the root of the phase worktree with the capture exported (`CAPDIR=<capture-dir>`). `<checks>` stands for `287-CHECKS.mjs` in the phase directory and `<phase-dir>` for the phase directory, both under `.planning/phases/`. The scratch area is written `<scratch>`. Output lines start at column 0, and nothing in them was edited except that the scratch path is replaced by `<scratch>`.

### Full run

Taken after the Task 1 commit and before this section was written, both commands exit 0.

```text
$ node <checks> --require-capture all
check 1: PASS (cells 1207, files 2)
check 2: PASS (citations 1437, resolved 1437)
check 3: PASS (read-time cells 259)
check 4: PASS (books 6)
check 5: PASS (books 6, moved 0)
check 6: PASS (files 24)
check 7: PASS (files 23, deliverables 11)
  - REVIEW .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-RESEARCH.md:313 digit-run
  - REVIEW .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-01-PLAN.md:13 digit-run
  - REVIEW .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-01-PLAN.md:14 digit-run
  - REVIEW .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-02-PLAN.md:13 digit-run
  - REVIEW .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-02-PLAN.md:14 digit-run
  - REVIEW .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-03-PLAN.md:15 digit-run
  - REVIEW .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-03-PLAN.md:16 digit-run
  - REVIEW .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-04-PLAN.md:13 digit-run
  - REVIEW .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-04-PLAN.md:14 digit-run
  - REVIEW .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-05-PLAN.md:13 digit-run
  - REVIEW .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-05-PLAN.md:14 digit-run
  - REVIEW .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-06-PLAN.md:13 digit-run
  - REVIEW .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-06-PLAN.md:14 digit-run
  - REVIEW .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-07-PLAN.md:13 digit-run
  - REVIEW .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-07-PLAN.md:14 digit-run
  - 7b paths changed by non-release commits since the merge base: 24
  - 7b list A: .planning/ROADMAP.md
  - 7b list A: .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-01-PLAN.md
  - 7b list A: .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-01-SUMMARY.md
  - 7b list A: .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-02-PLAN.md
  - 7b list A: .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-02-SUMMARY.md
  - 7b list A: .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-03-PLAN.md
  - 7b list A: .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-03-SUMMARY.md
  - 7b list A: .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-04-PLAN.md
  - 7b list A: .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-04-SUMMARY.md
  - 7b list A: .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-05-PLAN.md
  - 7b list A: .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-05-SUMMARY.md
  - 7b list A: .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-06-PLAN.md
  - 7b list A: .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-06-SUMMARY.md
  - 7b list A: .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-07-PLAN.md
  - 7b list A: .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-BASE03.md
  - 7b list A: .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-BASELINE.md
  - 7b list A: .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-CAPTURE-MANIFEST.md
  - 7b list A: .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-CAPTURE-PROTOCOL.md
  - 7b list A: .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-CHECKS.mjs
  - 7b list A: .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-CONTEXT.md
  - 7b list A: .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-DISCUSSION-LOG.md
  - 7b list A: .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-FINDINGS.md
  - 7b list A: .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-RESEARCH.md
  - 7b list A: .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-VALIDATION.md
  - 7b paths changed by 287 plan commits: 12
  - 7b list B: .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-01-SUMMARY.md
  - 7b list B: .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-02-SUMMARY.md
  - 7b list B: .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-03-SUMMARY.md
  - 7b list B: .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-04-SUMMARY.md
  - 7b list B: .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-05-SUMMARY.md
  - 7b list B: .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-06-SUMMARY.md
  - 7b list B: .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-BASE03.md
  - 7b list B: .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-BASELINE.md
  - 7b list B: .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-CAPTURE-MANIFEST.md
  - 7b list B: .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-CAPTURE-PROTOCOL.md
  - 7b list B: .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-CHECKS.mjs
  - 7b list B: .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-FINDINGS.md
$ node <checks> --self-test
self-test: 105/105 arms bite
```

Re-run on the finished findings file, because it changed. Taken after this section was written and before its commit, so check 7 scanned this file with the output above pasted in it. Exit 0, the seven summary lines:

```text
$ node <checks> --require-capture all
check 1: PASS (cells 1207, files 2)
check 2: PASS (citations 1437, resolved 1437)
check 3: PASS (read-time cells 259)
check 4: PASS (books 6)
check 5: PASS (books 6, moved 0)
check 6: PASS (files 24)
check 7: PASS (files 23, deliverables 11)
```

### Negative control

Following RESEARCH section 6. The real `287-BASELINE.md` is never edited: a byte backup is taken first, the four mutations are applied to a second scratch copy only, and the real file is compared with the backup afterwards.

1. Byte backup and `cmp` of the two.
2. Four mutations on the copy `<scratch>/mut/287-BASELINE.md`:
   - one digit of one cited whole-dollar cell in Part B1 (a key-list balance of $299 becomes $298);
   - the citation deleted from another Part B1 data cell (a key-list balance of $234,407);
   - $10 added to one Part C `Σ anchor_usd, counted (USD)` amount (the id-4 row, $93,143 becomes $93,153);
   - one appended line holding a UUID-shaped string, built at runtime by a printf of repeated hex characters, so no UUID literal sits in the command or in this file.

```text
$ cp <phase-dir>/287-BASELINE.md <scratch>/baseline.bak
$ cmp <phase-dir>/287-BASELINE.md <scratch>/baseline.bak
$ cp <phase-dir>/287-BASELINE.md <scratch>/mut/287-BASELINE.md
$ perl -0pi -e 's/\$299 \[c:roster#id-4-OKX-1\.account_balance_usdt\]/\$298 [c:roster#id-4-OKX-1.account_balance_usdt]/' <scratch>/mut/287-BASELINE.md
$ perl -0pi -e 's/\$234,407 \[c:roster#id-7-BYBIT-1\.account_balance_usdt\]/\$234,407/' <scratch>/mut/287-BASELINE.md
$ perl -0pi -e 's/\$93,143 \[d:sum col:anchor_usd \(USD\) where Counted in curve = yes\]/\$93,153 [d:sum col:anchor_usd (USD) where Counted in curve = yes]/' <scratch>/mut/287-BASELINE.md
$ printf '%s-%s-%s-%s-%s\n' "$(printf 'a%.0s' 1 2 3 4 5 6 7 8)" "$(printf 'b%.0s' 1 2 3 4)" "$(printf 'c%.0s' 1 2 3 4)" "$(printf 'd%.0s' 1 2 3 4)" "$(printf 'e%.0s' 1 2 3 4 5 6 7 8 9 10 11 12)" >> <scratch>/mut/287-BASELINE.md
```

3. The mutated copy under checks 1, 2, 4 and 7. It exits 1, and each check names its planted cell or class: check 1 `no-citation` on the cell whose citation was deleted, check 2 `value-mismatch` on the changed digit, check 4 `sigma-off` and `diff-off` on the changed Part C sum, check 7 `leak-uuid` on the appended line.

```text
$ node <checks> --require-capture --files <scratch>/mut/287-BASELINE.md 1 2 4 7
check 1: FAIL (cells 960, files 1), 1 problem(s)
  - <scratch>/287-BASELINE.md:110 no-citation: column "Key-list balance, DB (USD)" holds neither a citation nor a closed non-value
check 2: FAIL (citations 1029, resolved 1029), 1 problem(s)
  - <scratch>/287-BASELINE.md:109 value-mismatch: column "Key-list balance, DB (USD)" does not reproduce [c:roster#id-4-OKX-1.account_balance_usdt] (<capture-dir>/raw/roster.json)
check 4: FAIL (books 6), 2 problem(s)
  - <scratch>/287-BASELINE.md:179 sigma-off: "Σ anchor_usd, counted (USD)" is not the sum of the counted anchors, within the rounding allowance
  - <scratch>/287-BASELINE.md:179 diff-off: "Curve minus Σ anchors (USD)" is not the curve last point minus the Σ cell, within 1
check 7: FAIL (files 1, deliverables 1), 1 problem(s)
  - <scratch>/287-BASELINE.md:227 leak-uuid: a hard leak class matched
  - 7b diff scope: skipped (--files)
exit 1
```

4. The real table against its byte backup, then checks 1, 2, 4 and 7 on the real file:

```text
$ cmp <phase-dir>/287-BASELINE.md <scratch>/baseline.bak
cmp: identical, exit 0
$ node <checks> --require-capture --files <phase-dir>/287-BASELINE.md 1 2 4 7
check 1: PASS (cells 960, files 1)
check 2: PASS (citations 1030, resolved 1030)
check 4: PASS (books 6)
check 7: PASS (files 1, deliverables 1)
  - 7b diff scope: skipped (--files)
exit 0
```

No restore was needed, because the real file was never touched, so no `cp` back and no git checkout, restore or stash was used.

### Diff scope

Check 7b's two path lists from the full run above, verbatim:

```text
  - 7b paths changed by non-release commits since the merge base: 24
  - 7b list A: .planning/ROADMAP.md
  - 7b list A: .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-01-PLAN.md
  - 7b list A: .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-01-SUMMARY.md
  - 7b list A: .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-02-PLAN.md
  - 7b list A: .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-02-SUMMARY.md
  - 7b list A: .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-03-PLAN.md
  - 7b list A: .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-03-SUMMARY.md
  - 7b list A: .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-04-PLAN.md
  - 7b list A: .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-04-SUMMARY.md
  - 7b list A: .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-05-PLAN.md
  - 7b list A: .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-05-SUMMARY.md
  - 7b list A: .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-06-PLAN.md
  - 7b list A: .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-06-SUMMARY.md
  - 7b list A: .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-07-PLAN.md
  - 7b list A: .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-BASE03.md
  - 7b list A: .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-BASELINE.md
  - 7b list A: .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-CAPTURE-MANIFEST.md
  - 7b list A: .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-CAPTURE-PROTOCOL.md
  - 7b list A: .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-CHECKS.mjs
  - 7b list A: .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-CONTEXT.md
  - 7b list A: .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-DISCUSSION-LOG.md
  - 7b list A: .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-FINDINGS.md
  - 7b list A: .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-RESEARCH.md
  - 7b list A: .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-VALIDATION.md
  - 7b paths changed by 287 plan commits: 12
  - 7b list B: .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-01-SUMMARY.md
  - 7b list B: .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-02-SUMMARY.md
  - 7b list B: .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-03-SUMMARY.md
  - 7b list B: .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-04-SUMMARY.md
  - 7b list B: .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-05-SUMMARY.md
  - 7b list B: .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-06-SUMMARY.md
  - 7b list B: .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-BASE03.md
  - 7b list B: .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-BASELINE.md
  - 7b list B: .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-CAPTURE-MANIFEST.md
  - 7b list B: .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-CAPTURE-PROTOCOL.md
  - 7b list B: .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-CHECKS.mjs
  - 7b list B: .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-FINDINGS.md
```

This phase changed only `.planning/` paths, and its executor commits only paths in the phase directory. That is the falsifiable half of "records only" (RESEARCH section 6, PROOF-01 criterion 4).

### Readings are records

Every venue-doc quote and broker-report line (`287-BASE03.md`) and every screen text (`287-BASELINE.md` Part D) is recorded verbatim with its UTC time as a record of 2026-12-20's before-picture, never as proof that a fix works, and Phase 298 repeats the table on the deployed build.
