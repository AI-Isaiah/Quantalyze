# Phase 287: BOOKBASELINE — the founder's real book is measured on every surface before anything changes - Context

**Gathered:** 2026-12-20
**Status:** Ready for planning

<domain>
## Phase Boundary

Records only. No source, test, migration or workflow file changes. The phase writes a dated reconciliation table and its findings into this phase directory, taken on PROD before any v1.25 fix merges, so that every later v1.25 fix is judged against real numbers.

What is measured, per key and per book:
- the key-list balance on Profile → Exchanges (`api_keys.account_balance_usdt`, `account_balance_native`, `account_balance_usdt_close_date`);
- the AUM figure the app shows today, "Allocation equity" (`lib/book-figures.ts::bookEquityUsd` over the holdings summary), beside the book equity curve's last point (`allocator_equity_derived` kind `equity_curve`) and the sum of the per-key anchors (`key_inputs:<key>` `anchor_usd`);
- Holdings (`allocator_holdings` latest `asof` per key);
- Overview performance (the glance: YTD TWR, Sharpe, Max DD);
- Overview's risk section at `#risk` (there is no Risk tab; `?tab=risk` opens Overview at `#risk`);
- the factsheet figures of the book;
- each figure bound to its source column and its `computed_at`.

Beside each, the venue's own reading, which under P-2's 2026-12-20 note means **what each venue last reported to the service, as stored**: MT5 `account_info` equity and balance in the holdings poll's `raw_payload`; OKX and Bybit balance and position payloads in `allocator_holdings.raw_payload`; the derive's anchor and NAV mark in `key_inputs:<key>` and `api_key_nav_marks`.

BASE-03's items: each MT5 key's broker credit, the wallets that hold funds on each venue, and whether account identity (`api_keys.venue_account_id`) was stamped before a second key on the same venue was added.

Out of this phase: every fix (a wrong figure is a finding routed to the fix phase that owns it: 289 AUM and key-list balance, 291 units, 292 holdings, 293 performance and risk, 294 removal, 295 count-once), adding, disconnecting or deleting any key, and any venue-side check by the founder.

</domain>

<decisions>
## Implementation Decisions

### How the book is populated (BASE-01) and the deviation from the ROADMAP text
- No key is added for this phase, and the founder makes no venue check. This follows `REQUIREMENTS.md` P-2's note: "⭐ **2026-12-20 (founder, "Run it fully yourself"):** the baseline (BASE-02) is run by an agent alone, against what each venue last reported to the service; the founder adds no keys and makes no venue check for it, since the PROD books already hold OKX, Bybit and MT5 (USD and BTC) keys." — **Reversibility:** costly — adding a real PROD key through the founder's browser later would need a founder session this ruling removed.
- ⛔ DEVIATION, recorded here and in the ROADMAP's Phase 287 section per the deviation policy: ROADMAP success criterion 1 and the phase goal still say the keys "were added through Profile → Exchanges by an agent driving the founder's signed-in browser". P-2's 2026-12-20 note supersedes that sentence. BASE-01 is therefore judged on the keys the PROD books ALREADY hold: OKX, Bybit, MT5 USD and MT5 BTC keys, measured from `api_keys`. The verifier judges success criterion 1 by that note, not by the superseded sentence.
- What the deviation leaves unexercised, recorded and not claimed: the 409 `KEY_VENUE_ALREADY_CONNECTED` answer to a second key on an account that login already holds, and a newly added key reaching the book at the next nightly derive and poll. Identity stamping (BASE-03) is read from stored `venue_account_id` values and key creation order instead.
- No EUR-denominated account exists on PROD (MEASURED 2026-12-20: `api_keys.account_currency` holds only USD, BTC and NULL). BASE-01's "a EUR or BTC account where one exists" is met by the MT5 BTC account; the absence of a EUR account is recorded.

### Which books, and which login's screens
- Every book on PROD is measured from stored data: the six `allocator_equity_derived` `equity_curve` rows. They are named by the labels `v1.25-CODEBASE-RESEARCH.md` already uses for them: [id-7], [id-17], [id-23], [id-22], [id-20] and [id-4]. Keys get labels of the form `<book>-<VENUE><n>`, defined in the phase's capture file.
- The founder's signed-in Chrome shows ONE login. On 2026-12-20 it shows a book of 8 keys (4 MT5 of which one BTC, 3 Deribit, 1 Bybit), which is [id-17]. That is the login whose screens are read. It holds no OKX key, so OKX is measured from stored data only (books [id-7], [id-22], [id-20], [id-4]). The agent never signs out, never switches login and never types a credential.
- The other five books are DB-only: their screen cells read "screen not read", and any figure the app would compute (for example Allocation equity) is marked approximate, because a raw-row sum skips the app's supersession rules (`fetchLatestHoldingsPerKey`, `keyAccountOf`, `oneKeyPerAccountDay`).

### When the reading is taken
- The capture waits until the 2026-12-20 nightly has drained: no `derive_broker_dailies`, `derive_allocator_equity` or `poll_allocator_positions` job pending or running, and each book's `equity_curve` `computed_at` on 2026-12-20. At 01:05Z on 2026-12-20 the night was mid-flight (9 derive jobs running, 11 pending, 1 `failed_retry` on a handler timeout, 3 composes pending, 10 polls pending), so a reading then would mix two nights. A book that did not recompose keeps its older `computed_at`, stated as such. The key whose derive timed out is named by label with whether its retry landed.
- The screen pass is bracketed by `computed_at` reads: before and right after, so a recompose during the pass is caught.

### What counts as the venue's reading, and how honest the table is
- The venue column is titled "venue's last reading as stored", with its stored read time (`updated_at`, `marked_at` or the anchor's `anchor_asof`).
- Rows that agree by construction are flagged as circular: the curve's last point against the sum of the anchors is one writer checking itself, not a venue reconciliation.
- `api_keys.account_balance_usdt` has no write timestamp; the table says so rather than dating it.

### BASE-03: MT5 credit, funded wallets, identity stamping
- MT5 credit is NOT a stored field. The holdings poll stores only `equity`, `balance` and `currency` in `raw_payload`; `api_key_nav_marks` stores `nav_usd` and `open_pnl_usd`; `key_inputs` flows carry no deal type. Credit is therefore read from two sources, each named: (1) the founder's broker reports already on disk for the three parity accounts (the MT5 report's Summary "Credit Facility" line, dated from the report); (2) for every MT5 account, the stored days where `equity == balance` exactly, which by the MT5 account identity leaves credit plus floating profit at zero. Neither source is the venue's live read of `ACCOUNT_CREDIT`, and the table says which source each cell rests on. A nonzero credit from either raises F-9; an account neither source covers is recorded as "credit not measurable from stored readings" and reported as a founder question with a recommendation, never written as zero.
- ⛔ DEVIATION 2026-12-20 (planning, privacy; recorded here and in the ROADMAP's Phase 287 section): the broker reports cover only the three parity accounts, so a per-key broker-report credit verdict would mark a key as one of them in a public repo. Broker-report credit evidence is therefore published in tracked text only as aggregate counts of REPORTS (read, read zero, read nonzero), never per key and never as a key count; tracked per-key credit cells carry the stored-reading source only. The per-key broker verdicts stay in the sealed, untracked capture, which is kept in a durable gitignored directory of the main checkout (never a scratch area) until the founder has read it. A nonzero broker credit still raises F-9, phrased without naming the key. This narrows the sentence above ("the table says which source each cell rests on") for the broker source only.
- Funded wallets: the service reads OKX's trading account (`GET /api/v5/account/balance`) and Bybit's `UNIFIED` wallet (`/v5/account/wallet-balance`) only. Neither venue's funding wallet is read (Bybit's own doc points to a separate "Get All Coins Balance" endpoint for it), so funds held there are not in any stored reading. The table records, per key, which wallets the stored reading covers and which it cannot see.
- Identity stamping: per book and venue, the order of `api_keys.created_at` against whether `venue_account_id` is set, plus the per-tenant unique index `api_keys_user_exchange_venue_account_uniq` as the guard.

### Decided autonomously
- [Records] Q: "Where do raw PROD rows with real ids live?" → Selected: "In a capture directory outside the tracked tree (superseded 2026-12-20 in planning: a durable gitignored directory of the main checkout, never a scratch area; see the BASE-03 privacy DEVIATION), never tracked; the tracked files carry labels only" — the capture can be re-taken from PROD at any time.
- [Records] Q: "Which tracked files does the phase write?" → Selected: "287-BASELINE.md (the reconciliation table per key and per book), 287-FINDINGS.md (each disagreement with its routed fix phase), plus the normal PLAN, SUMMARY and VERIFICATION files" — file names inside the phase directory are free to change.
- [Records] Q: "Who takes the PROD, screen and venue-doc readings?" → Selected: "The phase agent itself (it holds the Supabase MCP, the Chrome tools and web fetch); executors and the verifier only compose and check tracked records from the capture, and never read PROD" — a records plan can be re-run.
- [Records] Q: "How are money figures written?" → Selected: "USD, rounded to whole dollars in the table, with the raw value in the capture" — presentation only.
- [Records] Q: "Deribit and Binance?" → Selected: "Deribit keys already in a book are read and recorded but judged out of scope per P-13; PROD holds no Binance key, recorded as such" — matches P-13.

### Claude's Discretion
None.

</decisions>

<code_context>
## Existing Code Insights

### Reusable Assets
- `lib/book-figures.ts::bookEquityUsd` and `HoldingsTabPanel` / `GlancePanel`: the "Allocation equity" figure the founder sees today.
- `latest-holdings-per-key.ts::fetchLatestHoldingsPerKey`: the per-key latest-`asof` read with supersession, which a raw SQL sum only approximates.
- `queries.ts::liveBaselineMetricsFromPerKeyDailies`: the glance's TypeScript blend, weighted by holdings.
- `widgets/lib/book-risk-input.ts::bookRiskInput` and `RISK_WIDGETS`: the six `#risk` widgets.
- `allocator_equity_compose.py::compose_allocator_equity`: writes the `equity_curve` row and its `payload.returns`, which the factsheet reads.
- `allocator_positions.py::fetch_allocator_holdings`: the holdings poll, which writes MT5 `raw_payload` `{equity, balance, currency}` and reads Bybit's `UNIFIED` row (`_extract_bybit_unified_walletbalances`) and OKX `cashBal` (`_extract_okx_cash_balances`).
- `mt5_deals.py`: classifies MT5 `CREDIT=3` and `BONUS=6` deals as external flows; the class is not persisted.

### Established Patterns
- Records phases bind every figure to its stored `computed_at`, never to `last_sync_at` or page load time.
- PROD reads go through the Supabase MCP, marker query first, one query per call, read only, no `SET ROLE`, no `GRANT`.
- Public repo: labels only, no ids, account numbers, logins, emails or home paths in tracked text. The MT5 parity accounts MM2, MM3 and FX-AI_V are never tied to a key label or an amount.

### Integration Points
- Screens: `/profile?tab=exchanges` (key list), `/allocations` Overview (glance, `#risk`), the Holdings tab, and the book's factsheet view, in the founder's signed-in browser.
- Downstream: 289, 291, 292, 293, 294, 295 and 298 read `287-BASELINE.md` as their before-picture; 298 repeats the table on the deployed build.

</code_context>

<specifics>
## Specific Ideas

- Research `v1.25-CODEBASE-RESEARCH.md` §1 holds a 2026-12-19 reading of these books. It is input for what to look at, never a source of figures for this phase's table: every figure here is re-read on 2026-12-20.
- Venue docs to read and name: MQL5 `AccountInfoDouble` constants (`ACCOUNT_BALANCE`, `ACCOUNT_CREDIT`, `ACCOUNT_PROFIT`, `ACCOUNT_EQUITY`), OKX v5 `GET /api/v5/account/balance`, Bybit v5 `/v5/account/wallet-balance`.

</specifics>

<deferred>
## Deferred Ideas

- Reading the funding wallets (OKX funding account, Bybit FUND) and the MT5 `ACCOUNT_CREDIT` field into stored data: a fix-phase item, routed through 287-FINDINGS.md to 289 BOOKAUM.
- The 409 check and the overnight arrival of a newly added key: left to 295 COUNTONCE's end-to-end test and 298 BOOKUAT.

</deferred>
