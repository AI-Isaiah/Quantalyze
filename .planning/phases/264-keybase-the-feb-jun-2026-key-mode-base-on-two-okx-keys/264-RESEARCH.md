# Phase 264: KEYBASE - Research

**Researched:** 2026-12-06
**Domain:** OKX key-mode `csv_daily_returns` base (Feb..Jun 2026) and the allocator equity compose
**Confidence:** HIGH on Item 1's mechanism and verdict; MEDIUM on two inferred links (listed); MEDIUM on Item 2 (explained by experiment, one PROD read settles it)

Public repo: ordinals and 8-char id prefixes only. Amounts are rounded thousands. No database access this session: every PROD fact below is the orchestrator's read of 2026-12-06, quoted as given. Claim tags: `[VERIFIED: path:line]` = file opened this session, `[CITED: url]` = OKX docs fetched this session, `[INFERRED]` = follows from the above but not observed, `[ASSUMED]` = training knowledge.

<user_constraints>
## User Constraints

No `264-CONTEXT.md` exists yet. Binding text is the ROADMAP `### Phase 264` entry (read this session, `.planning/ROADMAP.md:804-818`):

- Goal, verbatim: "On Feb..Jun 2026, the key-mode `csv_daily_returns` rows of two of the founder's four OKX keys are about 1.95x the matching strategy rows (April: key -4.15% against strategy -2.17%), while Sep..Nov they are equal. Diagnose which base is right, and repair the wrong rows with the founder's ruling."
- Second item, verbatim: "the equity curve of the founder's multi-venue allocator book whose OKX key is in no strategy does not move with that key's key-mode rows. ... Diagnose which inputs build that book's August and whether the key-mode rows should reach it."
- Phase 263 founder rulings that carry over: 262/263 SC-1 pattern, "Rows and chart line (Recommended)" (rows plus the USD unit segment, `updated_at` stamped, guarded transaction, recompute through the product job). Phase 262 D-01: a nightly OKX derive never rewrites a stored day older than the bills reach.
- Requirements: none mapped.
</user_constraints>

## Project Constraints (from CLAUDE.md)

- PROD reads: marker query first, every time (`shobj_description` on `pg_database`); PROD reads via MCP, one statement per call, never chained. A PROD write needs the founder's ruling and the 263 write discipline: guarded transaction, `float8send` before-capture (never default float text: 262's first attempt failed on 15-digit text), ROW_COUNT and post-update bit-equality checks, rollback file, clock outside 00:00-01:45 UTC, in-flight compute-job check, throwaway-lane proof (`scripts/pg-lane/run.sh`) of the positive path, the rollback and each refusal variant RED then GREEN (PROOF-01, byte-backup restore with `cmp`).
- Public repo: no PROD ids, home paths, account numbers or exact amounts in tracked text. Never write a CI skip token in a commit message.
- A phase ship deletes the `TODOS.md` entries it closes, names them in the CHANGELOG entry, and writes a CHANGELOG entry before the push (VERSION and package.json byte-equal 4-digit strings).
- Verification: `verified_at_sha` + `drift_subjects`, never `covered_digest`/`covered_files`.
- Memory/orchestration: never hand-dispatch gsd agents; phase agent runs stages inline; subagents ignore context warnings; agent briefs include mypy for analytics-touching work; no AI-attribution trailers.
- AGENTS.md: "This is NOT the Next.js you know" (irrelevant here: this phase is analytics-service Python plus PROD data).

---

## Summary

**Item 1 verdict: the strategy base (about 195-199k) is right through 2026-06-07; the two keys' base (about 100k) from 2026-03-31 is wrong.** The "outflow near 03-31/04-01" is not an event. It is the seam between two derives' write windows. The keys' Feb..03-30 rows come from a derive of 2026-06-25, when the account still held about 195k, so they carry the right base. The keys' 03-31..06-07 rows were rewritten by a derive of 2026-07-18, which anchored its backward NAV roll on the live balance of that day (about 100k, after about 95k left the trading account on or about 2026-07-03/04) and booked no outflow flow, so every day it rewrote was divided by a base about 95k too small. The derive could only rewrite from its bills reach (about 03-31, partial day), and it preserved rows older than its span, so the seam sits at the reach start. Both the live-equity roll and the missing flow are in the code as of the 07-18 deploy and the missing flow is still missing today.

**Why the flow is missing, and still is:** the product's OKX flow sources are the deposit-history and withdrawal-history endpoints only. `services/ccxt_flows.py` documents that these "structurally exclude own funding↔trading moves". The 95k left the trading account (the account `totalEq` measures) by a trading-to-funding style transfer. OKX records it as a bills type-1 Transfer row (subType 11 "Transfer in", 12 "Transfer out"), which the live derive never reads. The Phase 259/OKXHISTORY archive path does read exactly those bills (`okx_archive_classify._FLOW_SUBTYPES = ("11","12")`) and books them as flows, but only for strategy rows and only for gap days; that is why the strategy rows Jun..Jul carry the right base. Key mode has no such path.

**Strategy rows are right by construction, not by luck:** Feb..~May are the legacy per-day grid carried forward by Phase 167.1.2.2.2 plan 16 on 2026-10-12 04:52Z (`returns_grid_carry_forward`, 3 strategies, 124 rows; that grid is the 6-decimal rounding you see), computed in May when the account held about 195k. The late-May..Jul rows are the OKXHISTORY archive rebuild (union core with archive transfer bills booked as flows). Independent evidence agrees: `allocator_holdings` shows OKX spot USDT 193-198k every day 05-10..07-03, then exactly 100k from 07-04.

**Nothing in the product can recompute Feb..Jun for the keys today.** The live derive reaches 93 days and, since Phase 262, never rewrites older rows by design. The archive rebuild writes strategy rows only, `ON CONFLICT DO NOTHING`. So the wrong key rows (and their copy in the key_inputs USD unit segment) are frozen until an explicit repair.

**Item 2 verdict: probably not a defect; the figure measured is the wrong instrument.** I ran the real `compose_allocator_equity` on a synthetic book (long-history key X, key D joining 2026-08-02) and changed D's 08-02..08-19 returns 25-fold. D's returns DO reach both outputs: `payload.returns` window 1.63% to 1.22%, curve point 08-02 changes. What does NOT change is `curve[08-19] / curve[08-01] - 1`, to 8 decimals, because D's level on 08-19 is pinned by its live anchor and D is absent on 08-01. A window measured across D's join day (08-01 base) is invariant to D's own window returns by construction and also includes D's capital arriving. That reproduces the PROD symptom (window exactly unchanged while the single-key books, whose key spans the whole window, moved). It is inferred, not observed on PROD; one read settles it (below).

**Primary recommendation:** Rule the strategy base right; repair keys A and B rows for 2026-03-31..06-07 (and the same points in each key's USD unit segment) from strategy S1's complete series using the 263 SC-1 kit; recompute the two single-key books through the product job; book (or fold in) the live-derive gap (OKX type-1 transfer bills are not flows) so the next internal transfer does not freeze a new wrong stretch; close Item 2 as not-a-defect after the confirming read and pin the joiner behaviour with a GREEN arm.

---

## Item 1 - which base is right for Feb..Jun 2026

### Evidence (PROD, orchestrator reads 2026-12-06 and 2026-12-0x; quoted)

| Fact | Source |
|---|---|
| Key A (5ece5214, strategy S1 13f7b07f, book cab4217c) and key B (dd0876fa, S2 ec722557, book 37fbecf2): key rows 2026-02-28..06-07, then none until 08-02; rows written 06-25 and 07-18 ~15:40Z, never rewritten; A and B equal within 7e-7 | orchestrator |
| Implied base = daily_pnl / daily_return: both ~197-199k through 03-30; key ~104k on 04-01 and ~99-104k through June; strategy ~194-200k through 06-07; April ratio 1.92-1.98 (a denominator ratio) | orchestrator |
| S1 rows Feb..May written 2026-10-12 04:52:32 (same timestamp on S1 and S2), Jun..Jul 2026-10-23 05:48:27; Feb..Apr exactly 6 decimals; July all 0 | orchestrator |
| `allocator_holdings` keys A/B: OKX spot USDT ~198k on 05-10 (first snapshot), ~193-196k every day to 07-03 (snapshot 04:04Z), exactly 100k from 07-04 (04:09Z) | orchestrator |
| S1 and S2 rows differ: S2 sparse, 63 nonzero S1 days missing in S2, max diff 2.3e-4 on shared days; key_inputs USD unit segment of A and B covers 02-28..11-20 | orchestrator |
| OKX key_inputs `flows` = [] on all four keys | orchestrator |

### Q1 - which code wrote the key-mode rows of 2026-07-18, and how it chose its base

Code as it stood on the deploy of 2026-07-18 is `origin/main` `3a21b20e5` (v0.44.0.1, merged 2026-07-17 16:32Z; the next merge, #622, landed 17:06Z on 07-18 after the write at ~15:40Z), read with `git show 3a21b20e5:analytics-service/services/job_worker.py`. The first key-mode rows (2026-06-25) came from `7357bf8be` / `23fc6601f` ("per-key dailies foundation", v0.31.0.0 / v0.32.0.0).

- **Writer:** `run_derive_broker_dailies_job`, key mode (`is_key_mode = bool(job.get("api_key_id"))`), ccxt else-branch. [VERIFIED: job_worker.py@3a21b20e5:1869, 2524-2610]
  - Anchor: `equity, balance_error, open_unrealized_usd, upnl_unreadable = await fetch_account_equity_and_upnl_usd(ctx.exchange, venue)` (L2530-2533). Comment L2525-2527: "Current total equity = the initial-capital anchor (anchor-to-today, reconstruct backward). OKX is read via raw totalEq". OKX docs: totalEq is "Total account assets denominated in `USD`" [CITED: okx.com/docs-v5/en, Get balance, trading account]. It is the trading account's equity; whether funding-account assets are excluded is [ASSUMED] from OKX's trading/funding split (the code's own deposit-history comment says the same).
  - Realized: `realized = await fetch_all_trades(ctx.exchange, since_ms=None)` (L2536): bills (7-day) plus bills-archive (3 months), `pnl + fee` per bill (L1356-1380 in `exchange.py`@3a21b20e5). Type-1 transfer bills carry no `pnl`, so they are invisible here by construction.
  - Flows: `_deposits`/`_withdrawals = await fetch_ccxt_transfers(...)` (L2582-2587), nothing else. Floor `flow_retention_floor(venue, now)` (OKX 90 days).
  - Combine: `returns, meta = combine_realized_and_funding(realized, funding, account_balance=equity, external_flows=external_flows, open_unrealized_usd=...)` (L2665), the backward roll `nav[t-1] = nav[t] - pnl[t] - flows[t]` from the live anchor.
  - Persist: reconcile delete bounded to the derive's own span, then upsert. [VERIFIED: job_worker.py@3a21b20e5:2896-2900] quoted: "Rows OLDER than index.min() (written by an EARLIER derive when the retention floor sat further back) are strictly < span_start and fall OUTSIDE the ranged delete -> PRESERVED." `_span_start = returns.index.min().date().isoformat()` (L2900).
- **Base choice:** none beyond the roll. With flows [] (no deposit/withdrawal) every day's NAV is (live equity minus the P&L after it). On 07-18 live equity was about 100k, so every rewritten day's base was about 100k. This is exactly the key base in the data. [INFERRED from code plus the orchestrator's implied-base figures]
- **Where the "03-31/04-01 outflow" came from:** nowhere; it is the span start of the 07-18 derive. The 07-18 derive's returns index started at the first bill the archive served (a partial day, which is why the 03-31 value is "anomalously small"), and rows before it were preserved from the 06-25 derive, which rolled from 195k. Key rows 02-28..03-30 (06-25 derive) base ~197-199k; 03-31..06-07 (07-18 derive) base ~100k. The step at 04-01 is the seam. [INFERRED; two observations support it: the 03-31 partial value, and the first key row 02-28 (the 06-25 derive's own partial first day, 5 days after S1's first legacy day 02-23)]
  - The reach start landing on 03-31 (not on 07-18 minus 90 or 93 days = 04-16..04-19) is consistent with OKX serving "the last 3 months" cut on a calendar month boundary of its UTC+8 clock (Q2 2026 archive file "first 2026-03-31" is the same UTC+8 cut, ROADMAP `### Phase 259`). The 06-25 derive would then start 02-28 (March 1 UTC+8). This is [INFERRED] and [ASSUMED] for the month-cut behaviour of the live `bills-archive`; the PROD read R1 below confirms or kills it.
  - Funding/realized from the same bills reach, so no funding-only stretch existed in July (the 262 funding-vs-bills mismatch is a later phenomenon: it needs the 93-day walk).
- **Not transfer bills, not funding account equity, not the OKX archive:** the July derive reads none of them. [VERIFIED: the call list above]

### Q2 - which code wrote the strategy rows, why 6 decimals, and where it put the outflow

- **2026-10-12 04:52:32, Feb..~May rows:** not a derive. Phase 167.1.2.2.2 TRADESYNC plan 16, task "D-08 carry-forward": a PROD write that copied each OKX strategy's stored legacy per-day grid into `csv_daily_returns` as strategy-axis rows, with `series_provenance.legacy_ranges` entries `{source: returns_grid_carry_forward, recorded_at: 2026-10-12T04:52:59Z}`. [VERIFIED: `.planning/milestones/v1.20-phases/167.1.2.2.2-tradesync-live-strategy-keys-ingest-trades-daily-again-cron/167.1.2.2.2-16-SUMMARY.md`] quoted: "3 OKX strategies' legacy per-day points carried into csv_daily_returns (124 rows)", ranges "2026-02-23 | 2026-05-06" (S1), "2026-02-23 | 2026-05-23" (S2). Founder D-08 confirmation 2026-10-12: "Carry forward as measured (Recommended)". Same timestamp on S1 and S2 (04:52:32) matches one script.
- **Why 6 decimals:** the carried points are the stored grid (the plan compares them with the stored UNROUNDED `returns_series` and states the oracle `max_abs_diff` 7.8e-6 / 1.6e-6, which is the signature of 6-dp rounding). [VERIFIED: same SUMMARY, oracle table] A rounding error of at most 5e-7 per day is irrelevant for a repair.
- **Base of the legacy points:** computed by the original pipeline in May (`transforms.trades_to_daily_returns_with_status` on the stored `daily_pnl` PORTFOLIO trade rows, anchored on the balance of that day, about 195-198k). So they carry the pre-transfer base. [INFERRED from the stored `daily_pnl`/`PORTFOLIO` rows in `trades` and the implied-base agreement]
- **2026-10-23 05:48:27, Jun..Jul (and any rows from ~05-07 where S1's legacy ended):** consistent with the OKXHISTORY archive rebuild apply (`apply_okx_archive_rebuild`, which inserts only absent days inside the strategy's stored `unrecovered_gaps`, `ON CONFLICT DO NOTHING`), shipped as PR-A `f5dc21b30` (2026-10-16) with the quote-handling fix `d45af89df` merged 2026-10-23 01:10Z. [INFERRED: the date and the full-precision values fit; not observed. Confirm with R4.]
  - Its core is `okx_archive_rebuild.rebuild_union` (same `combine_realized_and_funding`, archive days prepended, live roll anchored on today's equity). [VERIFIED: `analytics-service/services/okx_archive_rebuild.py:1-80, 215-330`]. It books archive transfer bills as flows strictly before the live flow window opens: "archive transfer bills are used strictly before it and live deposits/withdrawals from it on". The 07-03 transfer sits in the Q3 file, before the live window of the 10-23 run (90 days, floor about 07-25), so it is booked as an outflow on its own day and the roll before it uses a 195k-class base. This is why Jun..07-02 rows carry the right base. The rebuild's own docstring names the case: "a trading-to-funding transfer on one side and the on-chain withdrawal on the other". [INFERRED that the 07-03 bill is the one booked; confirm with R4/R5.]
- **Where the strategy path placed the outflow:** on the archive's type-1 bill day, i.e. about 2026-07-03/04 by the holdings evidence, not in "June 8..Aug 1" (that window was only an inference from all-zero strategy returns; the holdings snapshots narrow it to 07-03 04:04Z..07-04 04:09Z). The date does not affect any key row: key rows end 06-07.

### Q3 - current code, and can anything recompute Feb..Jun?

| Path | Reach | Overwrites older rows? | Reads OKX type-1 transfer bills? | Key mode? |
|---|---|---|---|---|
| Nightly live derive (`run_derive_broker_dailies_job`) | 93 days (`OKX_BILLS_REACH_DAYS = 93`, `exchange.py:241`); today ~2026-09-04 | No since Phase 262 (`realized_reach_start=_okx_bills_reach_day(_now_utc)` at `job_worker.py:11407`, `:15467`; helper `:6103`) | No: deposits/withdrawals only (`job_worker.py:11047-11053`, `:15422-15425`; `ccxt_flows.py` docstring) | Yes |
| OKXHISTORY archive rebuild (`okx_archive_job.py`, `okx_archive_rebuild.py`) | Quarterly archive since 2021, never the current quarter | Never (`ON CONFLICT DO NOTHING`, "a live day always wins", gap days only) | Yes: `_FLOW_SUBTYPES ("11","12")` | No: targets are strategies on connected OKX keys (`okx_archive_job.py:646-690`) |
| `okx_zero_lead` (263) | reach..first mark | n/a | No | Both, sparse first mark only |

[VERIFIED: file reads above.] So **no existing product path recomputes Feb..Jun for a key.** Every night the derive rewrites only days inside its 93-day reach; the wrong Feb..Jun key rows, and their copies in `key_inputs:<key>` `payload.unit_segments.segments[].returns` (USD segment 02-28..11-20), are inert and permanent until written explicitly.

**What OKX can still serve for Feb..Jun today (2026-12-06):**
- `/account/bills`: "can retrieve data from the last 7 days"; `/account/bills-archive`: "can retrieve data from the last 3 months" [CITED: okx.com/docs-v5/en, Trading Account]. Neither reaches Feb..Jun.
- `bills-history-archive` (apply then get): "Apply for bill data since 1 February, 2021 except for the current quarter"; file link available "in 2 hours", link expiry "5 and a half hours", no need to re-apply the same quarter within 30 days [CITED: same]. Today the current quarter is Q4, so Q1 (Jan-Mar) and Q2 (Apr-Jun) 2026 and Q3 are all requestable. Q2 (596 bills, first 2026-03-31) and Q3 (1010 bills, through 2026-09-30) were already read once on PROD by OKXHISTORY; Q1 was never read (ROADMAP `### Phase 259`). The apply POST budget is 12 a day per user ID. The existing machinery is `okx_archive_rebuild` modes `preflight`/`calibrate`/`apply` with 1-4 `quarters`.
- Funding-account asset bills, deposit/withdrawal history ranges: [ASSUMED], not fetched this session (the OKX page chunks read did not contain them). Not needed for the recommended repair.

**Stored evidence of the true outflow date in the data model:** only `allocator_holdings` (live daily snapshot, 04:00Z). `api_key_flow_prices` is Deribit-only (`CHECK source = 'deribit_perp_1m_open'`, `baseline.sql:14228-14238`). `key_inputs.flows` is [] for the OKX keys. `position_snapshots` was not measured. The archive calibrate results keep only readings (`flow_totals_overlap`, `flow_seam` over a 7-day window around the seam, `okx_archive_job.py:2057-2130`, `:2361-2365`), not per-day flows, and the 07-03 transfer is outside the 10-23 run's seam window. The exact day is not needed for the repair (see above) and can be read from a fresh Q3 file if ever wanted.

### Q4 - recommendation with evidence, and repair options

**Which base is right: the strategy base.** Evidence, in decreasing strength: (1) `allocator_holdings` USDT 193-198k on every snapshot 05-10..07-03 contradicts a ~100k base for 05-10..06-07 directly; (2) the ratio of the two series in April (1.92-1.98) equals the base ratio (195/100); (3) two independent derives (the 06-25 key derive and the legacy strategy grid) agree on a ~197-199k base through 03-30; (4) the code explains the wrong base completely (live anchor after the outflow, no flow booked, rewrite from the reach start). April itself (before holdings start on 05-10) is [INFERRED] right at ~195k: a ~100k out-and-back inside April would have to exist and leave no trace; R3 (archive flow totals for Q2) closes it. Confidence: HIGH for 05-10..06-07, MEDIUM-HIGH for 03-31..05-09.

Affected key rows: 2026-03-31..06-07 on keys A and B, where the 07-18 derive wrote (about 69 calendar days, the nonzero ones matter). The 02-28..03-30 rows are fine to within the 0.3% March discrepancy (key base ~0.3% below S1's on big days; both derived on a consistent ~197-199k base, the difference is legacy-vs-derive method).

| Option | What it writes | Downstream | Cost / risk |
|---|---|---|---|
| **A (recommended): copy S1's complete series into keys A and B for 03-31..06-07, rows and USD unit segment** | ~69 rows x 2 keys in `csv_daily_returns` and the same points in each key's `key_inputs` USD segment (`payload.unit_segments.segments[0].returns`), one guarded transaction, 263 SC-1 kit adapted | books cab4217c and 37fbecf2 recompute through `derive_allocator_equity` (product RPC via `enqueue_compute_job`, as 263-06); strategies, S1/S2 analytics and unit-switch chart untouched | Smallest; proven pattern the founder approved; values are S1's (6-dp carry for Feb..~May-06, full precision after); S1 not S2 (S2 is sparse, see side finding) |
| B: rows only, leave the segment | rows only | the per-key chart that reads the unit segment keeps the old values | Leaves two copies disagreeing; 263 chose "Rows and chart line" for exactly this reason. Not recommended |
| C: product recompute for keys via a new key-mode archive rebuild (overwrite mode) over Q1/Q2/Q3 | new code in `okx_archive_job`/`okx_archive_rebuild` plus a founder-gated calibrate/apply per key | independent unrounded values | Large (new write path, 12/day apply budget, overwrite semantics against "a live day always wins"); the only way to avoid depending on the legacy grid. Defer unless the founder wants provenance-grade values |
| D: leave and annotate | none | books 1 and 2 keep a Feb..Jun return about 1.95x too large | The wrong stretch is permanent and feeds the allocator book; not recommended |

Downstream facts for A (all [VERIFIED] in code): books cab4217c and 37fbecf2 are single-key, so their `payload.returns` are the key's rows (`portfolio_returns`, `compose_allocator_equity` returns block, `allocator_equity_compose.py:238-380` and the `book_returns = portfolio_returns(...)` call at `:1084`); the $-curve rolls back from the live anchor through the same rows, so levels before 06-07 change and the end level does not (anchor-pinned). The key rows end 06-07 and resume 08-02, so nothing between is touched. The compose levels before 07-03 are about 95k too low in any case because the 07-03 transfer is booked as no flow in `key_inputs.flows` (single-key TWR is unaffected; dollar levels and any multi-key weights drawn from them are). That is a separate, smaller defect that Option A does not touch.

### Recurrence (live defect, not yet booked)

The nightly derive, key and strategy mode, switched and non-switched, books no OKX type-1 transfer. The next trading-to-funding (or any funding-account) move of a key with an OKX account makes every day inside the next 93-day reach divided by a wrong base each night; once those days age past 93 days they freeze (Phase 262) with the error. The 2026-08-19 move was the previous instance and Phase 262 repaired it by hand ("A1: the 2026-08-19 movement is a transfer"). Fix shape: read bills type 1 with subTypes in the existing `okx_archive_classify._FLOW_SUBTYPES` ("11","12", single source) from the same bills walk, value stable USD, and book as `ExternalFlow` through the existing `external_flows` seam, with the archive path's seam rule (archive flows before the live window, live from it on) so a day is never described by two sources. The straddle case in `okx_archive_rebuild` (on-chain withdrawal on the other side of the seam) must be reasoned about for the live path too (a trading-to-funding transfer followed by an on-chain withdrawal would otherwise be two flows for one trading-account outflow; the withdrawal endpoint covers the funding account, not the trading account; [ASSUMED] semantics, must be tested against a real bills fixture).

### Rulings for the founder (Item 1)

1. **Which base is right?** (a) Strategy base; key rows Mar 31..Jun 7 are wrong (Recommended); (b) leave both and annotate.
2. **Repair shape** (if 1a): (a) copy S1's series into keys A and B, rows plus USD segment, then recompute books cab4217c and 37fbecf2 (Recommended); (b) rebuild from the OKX Q1/Q2/Q3 archive through a new key-mode path (large); (c) rows only.
3. **The live-derive gap** (OKX internal transfers are not flows): (a) fix in this phase with a test RED on current code (Recommended if the founder expects further moves between his accounts; otherwise (b)); (b) book as its own v1.23 HARDEN phase and ship the repair now; (c) accept the recurrence.

### Code/data work each option implies

- **A:** a throwaway-lane kit (positive, rollback, 16+ refusal variants RED then GREEN, byte-backup restore), guards as 263-01, PROD write only on the coordinator's go, readback with `float8send`, then two `derive_allocator_equity` jobs, before/after per book (cumulative return, window, trustworthy/degrade), and a durability read after the next nightly chain. No analytics-service code change. Rows to write: for each of the two keys the days 03-31..06-07 where S1 has a row; days where S1 has no row stay as they are (and are reported: a key row with no S1 value is not overwritten and not deleted).
- **Recurrence fix:** new bills reader for type 1 (units: ccy USDT only, other ccy refused by name as `daily_pnl_non_usd_okx` already does), new flows into `job_worker.py:11047-11053` (non-switched) and `:15422` (member path), the switched builder's `external_flows`, `okx_archive_rebuild`'s live-flow seam; arms below.

### Side findings (record, do not scope)

- **S2 is sparse:** 63 nonzero S1 days are missing from S2 (S2's legacy carry ended 05-23 and the rebuild left gaps). Check `strategy_analytics.series_provenance.unrecovered_gaps` for S2 (R5). Its published headline would be understated; not this phase's goal, but the founder should know before copying values (use S1 for both keys).
- 263-06's note that key 4's night derive "refused" on `switch_anchor_unpriced` is Phase 256/261 territory; not touched.

---

## Item 2 - book 4d2b92f3 does not move with key D's rows

### What builds the book's August (code path)

`run_derive_allocator_equity_job` (`job_worker.py:19298`) reads all of an allocator's per-key `csv_daily_returns` (`_load_allocator_daily_returns`, keyset-paged per key, `:18862-18940`) and the `key_inputs:<key>` rows (flows, anchor, realized terminal, writer basis), resolves account groups (one counted key per exchange account), then calls `compose_allocator_equity` (`allocator_equity_compose.py:435`). [VERIFIED: file reads]

- Per-key level: `replay_key_equity(returns, flows, anchor, ...)` rolls back from the anchor: `E_{t-1} = (E_t - F_t)/(1 + r_t)`. [VERIFIED: `allocator_equity_derive.py:1443-1700`] Writer-basis mode (levels from stored day P&L instead of returns) exists only for Deribit and MT5 keys (`WRITER_BASIS_VENUES = frozenset({"deribit","mt5"})`, `job_worker.py:477`), so OKX key D is replayed on its returns.
- `payload.curve` = the sum of key levels (`allocator_equity_curve`), `payload.returns` = `portfolio_returns` = `r_t = sum_k E_{k,t-1} r_{k,t} / sum_k E_{k,t-1}` where a key's first day is a join (not in the sum) (`allocator_equity_compose.py:238-380`). `weights` (`_current_equity_weights`) only feed the segment blend, not these outputs.
- The flags the orchestrator listed are ordinary for this shape: `window_truncated` = any key's coverage is a strict subset of the union (key D starts 08-02, the Deribit keys start 2023); `sole_key` = a coverage segment with one covering key (the pre-08-02 days); `classified_rotation` = a disjoint coverage hand-off (`allocator_equity_derive.py:2832-2852`); `writer_basis` = the Deribit/MT5 keys. No code path discards key D's rows.

### Experiment (this session, reproducible, no PROD)

Script `scratchpad/exp_compose.py` (not tracked) called the real `compose_allocator_equity` with key X (1M anchor, 2026-01-01..12-05, r = 0.1%/day) and key D (100k anchor, 2026-08-02..12-05, r = 0.05%/day outside the window), then multiplied D's 08-02..08-19 returns by 25:

| Measure | D window -0.01%/day | D window -0.25%/day |
|---|---|---|
| curve 08-01 | 881,670 | 881,670 |
| curve 08-02 | 977,458 | 981,415 (moves) |
| curve 08-19 | 992,421 | 992,421 (does not move) |
| curve[08-19]/curve[08-01] - 1 | 0.12561404 | 0.12561404 (identical to 8 dp) |
| compounded `payload.returns` 08-02..08-19 | 1.6323% | 1.2225% (moves) |

[VERIFIED: ran against `analytics-service/services/allocator_equity_compose.py` in the qz-264 worktree with the repo venv.] Flags in the run: `degraded, sole_key, window_truncated`, the same family the PROD book carries.

### Root cause (inferred, to be confirmed by R6/R7)

Design intent (docstrings, `allocator_equity_compose.py:1-30`, `:238-300`): a key's returns drive its level and the book return; key D's rows are meant to reach both. They do. A window measured from curve levels across D's join day (base 08-01) is invariant to D's own window returns: the end level is pinned by D's live anchor and D is absent from the base. The PROD figure (+8.9775% across a stretch that also contains D's +117k arrival on 08-02 and the +287k on 08-21) is a dollar ratio of that kind, not a time-weighted return. The single-key books moved because their key spans the whole window, so a window-start base includes the key. [INFERRED: the PROD instrument was not stated; the experiment reproduces the symptom exactly.]

Is it a defect? No for the compose. Two residual points: (a) a dollar window across a joiner's day is not a return, and no product surface should show it as one (not audited this session; ask the orchestrator which surface or script produced "+8.9775%"); (b) if R6 shows `composed_at` older than the 13:47 recompute or R7 shows D's interior levels and `payload.returns` unchanged since before 263's write, the explanation is wrong and a real upstream defect exists (candidates, ranked: the recompute persisted nothing; a returns-stamp or account-group exclusion left key D out of `returns_by_key`; D counted under another key of its account). None is supported by code reading.

### Test shape

Because the compose is not defective, there is no RED arm to write. The valuable test is a GREEN arm that would turn RED on a regression: compose a two-key book where key D joins mid-history, change D's window returns, and assert (i) `payload.returns` over the window changes in the expected direction by the expected weight, (ii) the curve points strictly inside the window change, (iii) the end-level and `curve[end]/curve[pre-join]` do NOT change (documenting why the dollar window is not a return). Put it beside the existing compose tests (`analytics-service/tests/test_allocator_equity_compose*.py`, harness: `compose_allocator_equity` directly, no DB) and neuter-check it (PROOF-01: neuter `portfolio_returns` to ignore D, see RED). If R6/R7 contradict the explanation, the RED test is a job-level arm driving `run_derive_allocator_equity_job` with a fake supabase (the `StrategyDb` style harness in `tests/test_nav_marks_derive_apply.py`), editing a counted key's stored `csv_daily_returns` rows and asserting the persisted `equity_curve` payload changes.

### Rulings for the founder (Item 2)

1. **Close Item 2 as "not a defect, the measure was a dollar window across a join"** after R6/R7 (Recommended), adding the GREEN pin arm; or (b) if R6/R7 contradict, keep it open as a defect with the job-level RED arm.

---

## Standard Stack (this phase)

No new packages. Existing: `analytics-service` Python 3.x, pandas 3.0.3 (`import pandas` in the repo venv gave 3.0.3), pytest (`analytics-service/` only), `scripts/pg-lane/run.sh` for the SQL kit proof, `scripts/local-stack` not needed. Package Legitimacy Audit: not applicable (no installs).

## Architecture Patterns

### Architectural Responsibility Map

| Capability | Primary Tier | Secondary | Rationale |
|---|---|---|---|
| Key-mode daily returns derive | analytics-service worker (`job_worker.py`) | Postgres (`csv_daily_returns`, `key_inputs`) | writer of the rows |
| OKX flow booking | analytics-service (`ccxt_flow_fetch`, `ccxt_flows`, `okx_archive_*`) | OKX API | where an internal transfer must be read |
| Book composition | analytics-service (`allocator_equity_compose/derive`) | `allocator_equity_derived` | reads rows, writes the display payload |
| Repair write | PROD Postgres via guarded SQL kit (no repo code) | `derive_allocator_equity` job | 263 SC-1 pattern |

### System data flow (key mode)

```
OKX bills(7d)+bills-archive(3mo) --pnl+fee--> realized daily P&L ---+
OKX funding bills (type 8) -------------------> funding -------------+--> combine_realized_and_funding
OKX deposit/withdrawal history --------------> external_flows -------+      (backward roll from live totalEq)
OKX totalEq (trading account) ---------------> anchor ---------------+
OKX type-1 transfer bills ------X NOT READ (live path)  |  read by okx_archive_* (strategy rows only)
  --> returns[reach..today] --> delete+upsert inside [min,max] --> csv_daily_returns(api_key_id) + key_inputs
  --> derive_allocator_equity: replay_key_equity per key --> curve ($), returns (TWR) --> equity_curve payload
```

### Anti-patterns

- Re-deriving a stored day older than the bills reach (Phase 262 forbids it; a repair is an explicit guarded write, not a derive).
- Treating a dollar-level ratio across a key's join day as a return.
- Writing floats captured through default text (use `float8send`).

## Don't Hand-Roll

| Problem | Don't build | Use instead | Why |
|---|---|---|---|
| Classifying OKX bill subtypes | a second table | `okx_archive_classify.SUBTYPE_BUCKETS` / `_FLOW_SUBTYPES` | single source; unknown subtype nonzero already stops by name |
| USD-signed flows | ad hoc sign handling | `ExternalFlow`, `ccxt_rows_to_dated_flows` conventions | NAV core validates shape |
| PROD write discipline | a new guard shape | the 263-01 kit (guards, `float8send`, rollback, lane proof) | already proven RED/GREEN |
| Recompute of a book | hand SQL into `allocator_equity_derived` | `enqueue_compute_job` -> `derive_allocator_equity` | 263-06 did it; product path |

## Common Pitfalls

1. **Mistaking a write-window seam for an event.** The 04-01 step is the 07-18 derive's span start. Any "outflow date" read from a returns seam is suspect; use holdings or bills.
2. **Copying S2.** S2 is sparse; copy S1's complete series for both keys (A and B agree within 7e-7).
3. **15-digit float text** in before-capture (262's first attempt refused 54 rows for this).
4. **Forgetting the unit segment.** Key rows alone leave the USD segment (02-28..11-20) disagreeing; 263 wrote both.
5. **Reading a dollar window as a return** (Item 2).
6. **Nightly overwrite is gone but so is the nightly heal:** nothing will fix a wrong key row older than 93 days later; verify durability only by read.

## Code Examples

The July-era seam (the quoted comment is the load-bearing text):

```python
# Source: analytics-service/services/job_worker.py @ 3a21b20e5 L2896-2900
#     window. Rows OLDER than index.min() (written by an EARLIER derive when the
#     retention floor sat further back) are strictly < span_start and fall
#     OUTSIDE the ranged delete -> PRESERVED.
_span_start = returns.index.min().date().isoformat()
```

Today's equivalent guard (what keeps the wrong rows frozen):

```python
# Source: analytics-service/services/job_worker.py:6103-6115 (Phase 262)
def _okx_bills_reach_day(now_utc: datetime) -> str:
    return (now_utc.date() - timedelta(days=exchange_module.OKX_BILLS_REACH_DAYS)).isoformat()
```

Test shape for the recurrence fix (RED on current code): drive the real `run_derive_broker_dailies_job`, OKX key mode, bills fixture with one pnl day of +1,000 on day D-3, a type-1 subType-12 transfer-out bill of 95k-class on day D, empty deposit/withdrawal history, live `totalEq` 100k-class. Assert day D-3's return is about 0.51% (base 195k), not about 1.0% (base 100k). Harness: `tests/test_nav_marks_derive_apply.py` (`StrategyDb`, `derive_ccxt_strategy`) and `tests/test_okx_reach_guard.py` (private copy allowed; shared harnesses are not edited). Neuter check: stub the new transfer reader to `[]`, see RED, restore from a byte backup (`cp`, `cmp`).

## State of the Art

| Old | Current | When | Impact |
|---|---|---|---|
| Key derive overwrote everything from its reach | Never rewrites a day older than the bills reach | 2026-11-28, `22e5152fd` | wrong old rows now permanent until repaired |
| No archive read | Quarterly `bills-history-archive` for strategies | 2026-10-16.., `f5dc21b30` | strategy rows Jun..Jul carry the transfer; key rows never did |

## Runtime State Inventory

(This phase is a data repair, not a rename; recorded for the planner.)

| Category | Items | Action |
|---|---|---|
| Stored data | `csv_daily_returns` rows of keys A/B 03-31..06-07; copies in `allocator_equity_derived` `key_inputs:<A|B>` USD unit segment; books cab4217c and 37fbecf2 `equity_curve` payloads | guarded write + two recompute jobs |
| Live service config | none | none |
| OS-registered state | none | none |
| Secrets/env vars | PROD DB password read from Keychain by the founder-run kit (no value tracked) | none |
| Build artifacts | the 263 kit lives outside the repo (scratchpad plus user cache) | rebuild a fresh kit; do not reuse stale hashes |

## Assumptions Log

| # | Claim | Section | Risk if wrong |
|---|---|---|---|
| A1 | OKX serves the live `bills-archive` "last 3 months" cut on a calendar-month boundary of UTC+8, so the 07-18 derive's span began 03-31 | Q1 | The seam attribution rests on observed data (03-31 small value, 02-28 first row), not on this; if wrong, the seam still equals the 07-18 derive's reach start, only the arithmetic differs. R1 settles it |
| A2 | The strategy Jun..Jul rows (10-23 05:48:27) are the OKXHISTORY apply and booked the 07-03 transfer from the Q3 archive | Q2 | If instead they came from a nightly derive, the "strategy base is right" verdict still holds (holdings evidence) but the explanation of the outflow placement changes. R4 settles it |
| A3 | The legacy grid points (Feb..May-06/23) were computed by the original pipeline on a ~195-198k base | Q2 | If computed on a different base the Feb..May agreement with key rows through 03-30 would be coincidence; the holdings evidence still supports ~195k |
| A4 | totalEq excludes funding-account assets; the 95k moved by a trading-to-funding (internal) transfer | Q1 | If it was an on-chain withdrawal the July flow fetch would have booked it (withdrawal-history, inside the 90-day floor) and key base would be ~195k, which contradicts the data; so the data themselves support an internal transfer. R5 confirms |
| A5 | OKX funding-account (asset) bills/deposit/withdrawal history ranges | Q3 | Not used by the recommendation |
| A6 | The orchestrator's "+8.9775% window" is a dollar-curve ratio with its base before key D joined | Item 2 | If it is a returns-based window the explanation fails and Item 2 stays open; R6/R7 settle it |
| A7 | S2's gaps are in `unrecovered_gaps` | Side finding | Cosmetic |

## Open Questions (RESOLVED)

1. **Does the founder want the live-derive gap fixed here or booked?** (Ruling 3.)
   RESOLVED: fixed in 264, per CONTEXT founder ruling 3 ("Live defect: "Fix it in 264 (Recommended)"."), planned as 264-03, 264-06 and 264-05.
2. **Which instrument produced the Item 2 "window"?** Needed to say whether any product surface shows a dollar window as a return.
   RESOLVED: the curve's level ratio (+8.977%), which counts key D's joining capital as a step, while the flow-adjusted `returns` compound to +4.2368%; see "Item 2 instrument (observed)" at the end of this file. Closed as not a defect with a GREEN pin (ruling 4, plan 264-04).
3. **Exact 07-03 transfer day and amount** (only if the founder wants the flow booked in `key_inputs.flows` so book dollar levels before 07-03 are right). Needs a fresh Q3 `bills-history-archive` read or an accepted [INFERRED] day; not needed for the key-row repair.
   RESOLVED: not booked in 264; CONTEXT Deferred Ideas records the pre-07-03 compose dollar levels on books 1 and 2 as a known limit.

## Environment Availability

| Dependency | Required by | Available | Notes |
|---|---|---|---|
| Repo venv (`analytics-service/.venv` in the main checkout) | tests, experiment | yes (pandas 3.0.3) | the qz-264 worktree has no venv of its own; tests run from `analytics-service/` |
| Docker / `scripts/pg-lane/run.sh` | kit proof | not probed this session | Docker rule: clean up after use |
| PROD read (MCP) | R1-R7 | orchestrator only | one statement per call |

## Validation Architecture

| Property | Value |
|---|---|
| Framework | pytest (run from `analytics-service/` only), `src/__tests__` for TS pins if any |
| Quick run | `cd analytics-service && ../analytics-service/.venv/bin/python -m pytest tests/test_okx_reach_guard.py -x -q` (adapt to the new file) |
| Full suite | `cd analytics-service && pytest -q`; CI mypy strict must be in every analytics-touching brief |

### Phase Requirements -> Test Map (no mapped requirement IDs; by ruling)

| Behavior | Type | Command / shape | Exists |
|---|---|---|---|
| Key rows 03-31..06-07 of keys A and B equal S1 bit for bit after the write; segment points equal; other rows byte-identical | SQL kit lane proof + PROD readback | the 263-01 kit shape | Wave 0 (new kit) |
| Book recompute moves books cab4217c and 37fbecf2 and nothing else | PROD before/after | per-book table as 263-06 | Wave 0 |
| (if ruling 3a) live derive books an OKX type-1 transfer-out as a flow | pytest, RED on current code | shape above | Wave 0 |
| Joiner key's window returns reach `payload.returns` and interior curve, not the end level | pytest GREEN pin, neuter RED | compose-level, shape above | Wave 0 |

Wave 0 gaps: new kit (untracked), the transfer-bills fixture, the compose pin file. Sampling: per task `pytest` of the touched file; phase gate full suite + mypy.

## Security Domain

| ASVS | Applies | Control |
|---|---|---|
| V5 Input validation | yes | OKX bill rows are untrusted: strict parse, closed subtype table, non-USD refused by name, finite checks (`_finite_float`) |
| V6 Cryptography | no | none new |
| V4 Access control | yes | worker-only (`service_role`) writes; kit runs under the PROD marker guard; no key material |
| Data exposure | yes | no amounts or ids in tracked text, logs, `last_error` (existing rule for archive reads) |

Known threats: a mis-signed flow shifts every earlier day's base (the very defect here); a PROD write with default-text floats refuses or mismatches; a stale rollback kit.

## Sources

### Primary (HIGH)
- Repo files read this session: `analytics-service/services/{job_worker,broker_dailies,exchange,ccxt_flows,ccxt_flow_fetch,allocator_equity_compose,allocator_equity_derive,okx_archive_rebuild,okx_archive_job,okx_archive_classify}.py`, `git show 3a21b20e5:...` for the 2026-07-18 code, `supabase/schema/baseline.sql` (table shapes), `.planning/ROADMAP.md`, phase 262/263/259 CONTEXT and SUMMARY files, the TRADESYNC plan 16 SUMMARY and CONTEXT D-08.
- Experiment: `compose_allocator_equity` driven in the repo venv.
### Secondary (MEDIUM)
- [CITED: https://www.okx.com/docs-v5/en/] `bills` last 7 days, `bills-archive` last 3 months, `bills-history-archive` "since 1 February, 2021 except for the current quarter", transfer type 1 subTypes 11/12, `totalEq` definition.
### Tertiary
- Funding-account endpoint ranges: not fetched.

## Metadata

**Confidence:** Item 1 verdict and mechanism HIGH; seam arithmetic MEDIUM (A1); Item 2 explanation MEDIUM (A6). **Valid until:** 2026-12-13 (the 93-day reach and holdings move nightly; re-read before writing).

---

## PROD reads for the orchestrator (read-only, marker query first, one statement per call)

Use id prefixes with `LIKE`. Nothing below needs a full id in tracked text.

**R1 - confirm the write-window seam (key A; repeat for key B).**
```sql
SELECT (updated_at AT TIME ZONE 'UTC')::date AS written_on, min(date) AS first_day, max(date) AS last_day, count(*) AS n
FROM public.csv_daily_returns
WHERE api_key_id::text LIKE '5ece5214%' AND date BETWEEN '2026-02-01' AND '2026-06-30'
GROUP BY 1 ORDER BY 1;
```
Expected: one group ending 2026-03-30 written 06-25, one starting 03-31 written 07-18.

**R2 - key against S1 per day (the repair set).**
```sql
SELECT k.date, k.daily_return AS key_r, s.daily_return AS s1_r, k.daily_return / NULLIF(s.daily_return, 0) AS ratio
FROM public.csv_daily_returns k
LEFT JOIN public.csv_daily_returns s ON s.date = k.date AND s.strategy_id::text LIKE '13f7b07f%'
WHERE k.api_key_id::text LIKE '5ece5214%' AND k.date BETWEEN '2026-02-28' AND '2026-06-07'
ORDER BY k.date;
```
Reads which key days have no S1 row, the ratio by day, and whether 02-28..03-30 stay within the 0.3% band.

**R3 - magnitude of the error on the book (what the repair moves).**
```sql
SELECT count(*) AS n,
       exp(sum(ln(1 + k.daily_return))) - 1 AS key_cum,
       exp(sum(ln(1 + s.daily_return))) - 1 AS s1_cum
FROM public.csv_daily_returns k
JOIN public.csv_daily_returns s ON s.date = k.date AND s.strategy_id::text LIKE '13f7b07f%'
WHERE k.api_key_id::text LIKE '5ece5214%' AND k.date BETWEEN '2026-03-31' AND '2026-06-07';
```

**R4 - provenance of S1's rows (settles A2 and the Jun..Jul source).**
```sql
SELECT series_provenance FROM public.strategy_analytics WHERE strategy_id::text LIKE '13f7b07f%';
```
Dates and sources only (`legacy_ranges`, `reconstructed_ranges`, `unrecovered_gaps`). Repeat for `ec722557` (S2: gaps, side finding).

**R5 - day of the transfer, from the daily snapshot (already read; one statement to bound it to the hour).**
```sql
SELECT asof, symbol, value_usd, created_at, updated_at
FROM public.allocator_holdings
WHERE api_key_id::text LIKE '5ece5214%' AND asof BETWEEN '2026-07-02' AND '2026-07-05' AND holding_type = 'spot'
ORDER BY asof, symbol;
```

**R6 - did the 263 recompute persist for the multi-venue book (Item 2).** Allocator = owner of key D.
```sql
SELECT computed_at, payload->'inputs'->>'composed_at' AS composed_at, payload->'inputs'->>'n_keys' AS n_keys,
       jsonb_array_length(payload->'curve') AS points, jsonb_array_length(payload->'returns') AS returns_rows
FROM public.allocator_equity_derived
WHERE kind = 'equity_curve'
  AND allocator_id = (SELECT user_id FROM public.api_keys WHERE id::text LIKE '7df15171%');
```
If `composed_at` is older than 2026-12-01 13:47Z the recompute did not persist and Item 2 is a different problem.

**R7 - the curve and returns around the join, to test the dollar-window explanation.**
```sql
SELECT p->>'date' AS d, (p->>'equity_usd')::float8 AS equity_usd
FROM public.allocator_equity_derived a, jsonb_array_elements(a.payload->'curve') p
WHERE a.kind = 'equity_curve'
  AND a.allocator_id = (SELECT user_id FROM public.api_keys WHERE id::text LIKE '7df15171%')
  AND p->>'date' BETWEEN '2026-07-31' AND '2026-08-21'
ORDER BY 1;
```
then the same for `payload->'returns'` (`r` for 2026-08-01..08-20). Predicted: `equity_usd` on 08-19 and 08-01 unchanged by 263; interior days and `returns` rows 08-03..08-19 shifted by about key D's weight times its change. Compare with the pre-write snapshot of this payload if the 263 session kept one (it kept per-book before/after figures). Also tell which instrument computed "+8.9775%".

**R8 - OKX Q2 archive flow totals (April check; only if the founder wants April proven).** The OKXHISTORY calibrate results store readings in `compute_jobs.metadata` (no `result` column exists, `baseline.sql` compute_jobs shape). `SELECT id, status, created_at, metadata FROM public.compute_jobs WHERE kind = 'okx_archive_rebuild' ORDER BY created_at DESC LIMIT 10;` and read for flow readings; per-day flows are not stored, so a fresh calibrate (apply POST budget) is the only exact source.

## Orchestrator PROD reads, 2026-12-06 (PRODUCTION marker, read only)

- **R1, the seam (observed).** Keys A and B key-mode rows below 2026-07-01 come from exactly two writes each: 2026-06-25 ~06:51Z wrote 02-28..03-30 (31 rows), 2026-07-18 ~15:40Z wrote 03-31..06-07 (69 rows). The base break sits exactly on the write boundary, so the "03-31/04-01 outflow" is the 07-18 derive's span start, not an event.
- **Implied base (observed).** daily `PORTFOLIO` pnl / return: key and S1 both ~196-199k through 03-30; from 03-31 the key base is ~99-104k while S1 stays ~194-200k through 06-07.
- **Independent equity (observed).** `allocator_holdings` spot USDT for keys A/B: ~198k on 05-10, ~193-196k every day through the 07-03 snapshot, exactly 100k from the 07-04 snapshot on. The ~95k outflow happened between 07-03 ~04:04Z and 07-04 ~04:09Z, after the key rows end (06-07). Holdings start 05-10, so 03-31..05-09 is inferred from the absence of any matching inflow.
- **R3, size (observed).** 03-31..06-07, 69 rows per key, every day has an S1 row: key A -4.0454%, key B -4.0453%, S1 -2.1097%.
- **Item 2 instrument (observed).** Book 3's curve 08-01 -> 08-19 level ratio is +8.977% (the figure 263 reported). It counts key D's capital joining on 08-02 as a level step, and the level at 08-19 is pinned by D's live anchor. The book's flow-adjusted `returns` over 08-02..08-19 compound to +4.2368% (18 rows; 08-02 +0.022%, 08-03 -0.212%), `inputs.composed_at` 2026-12-05 01:44Z. No pre-263 snapshot of the `returns` array exists, so the before/after move of the returns window cannot be read back; the researcher's synthetic run of the real compose shows key D's rows do move `returns`.
