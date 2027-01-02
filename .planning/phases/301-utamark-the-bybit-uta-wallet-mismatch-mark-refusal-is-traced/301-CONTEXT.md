# Phase 301: UTAMARK — the Bybit uta_wallet_mismatch mark refusal is traced to its cause and fixed - Context

**Gathered:** 2026-12-20
**Status:** Ready for planning the fix plans (plan 01, the probe, is complete; see "Probe outcome")

<domain>
## Phase Boundary

The live Bybit key in the screen book, id-17-BYBIT-1, has had its nightly NAV mark refused with `uta_wallet_mismatch` since mark day 2026-11-30, so the book carries its last stored mark forward (`stale_mark_carry`). This phase measures on PROD why Bybit's `totalWalletBalance` and our own priced wallet disagree, fixes that cause, and, widened by the founder on 2026-12-20, counts the key's BTC (non-stable collateral) in its anchor from the change day, so the key marks every night again.

What PROD already shows (Supabase MCP reads, 2026-12-20, marker query first):

- The key's `nav_mark_refusal` row reads `uta_wallet_mismatch`, first seen 2026-11-30, last seen 2026-12-19.
- `api_key_nav_marks` holds a mark every day through mark day 2026-11-29 (NAV [withheld], open profit [withheld], read 2026-11-30T00:16Z), and none after.
- `allocator_holdings` spot rows held USDT only through asof 2026-11-30. From asof 2026-12-01 they hold [withheld] BTC, unchanged since, plus USDT. The refusal begins on the first mark read after BTC entered the UNIFIED wallet.
- The BTC price our wallet uses agrees with the stored `benchmark_prices` BTC close within about 1% each day, so our ticker is not the cause.
- PROD stores only the refusal token, never Bybit's own totals, so the venue side can only be measured on the worker.

The two readings `uta_wallet_mismatch` compares (`_read_bybit_uta_mark`, `analytics-service/services/equity_reconstruction.py`):

- Bybit's `totalWalletBalance`. The Bybit v5 wallet-balance doc (https://bybit-exchange.github.io/docs/v5/account/wallet-balance) says: "Account wallet balance (USD): ∑Asset Wallet Balance By USD value of each asset".
- Our wallet: Σ ccxt `balance["total"]` × `fetch_ticker("<COIN>/USDT")` last, stablecoins at 1.0 (`_price_wallet_totals`). ccxt's `bybit.parse_balance` sets a coin's `total` from `walletBalance`.
- The refusal fires when they differ by more than max($1, 0.5% of our wallet).

The same doc gives "totalMarginBalance: Account margin balance (USD): totalWalletBalance + totalPerpUPL" and "totalAvailableBalance … Cross Margin: totalMarginBalance - Haircut - totalInitialMargin". It does not say whether `totalWalletBalance` carries Bybit's collateral value ratio. The collateral-info and tiered-collateral-ratio pages do not say either.

The leading hypothesis, unproven: Bybit values BTC in `totalWalletBalance` at its collateral value ratio, or excludes it because `collateralSwitch` is off. The probe decides this.

</domain>

<decisions>
## Implementation Decisions

### Founder rulings, 2026-12-20 (AskUserQuestion, relayed by the coordinator; recorded verbatim)
- Q1, how SC-1 is measured on PROD: "Yes, probe first (Recommended)". Plan 01 is a read-only probe. It prints ratios and booleans only: `totalWalletBalance` vs our priced wallet (all coins, and collateral-enabled coins only), per-coin `usdValue`/`equity` vs ticker last, `collateralSwitch` and `marginCollateral` per coin, and Σ `usdValue` vs `totalEquity`. It ships as its own PR. The phase agent reports it green and the main session merges it. The main session then runs it once on the Railway worker, with the exact command the plan gives, and passes the output back. The fix is planned only after that. — **Reversibility:** costly — a probe run touches a production worker's start command and is a founder-approved step; a second run costs another approval.
- Q2, whether the key's BTC counts: "Yes, count BTC (Recommended)". Phase 301 is widened. BTC (non-stable collateral) on Bybit counts in the key's anchor at the stored daily BTC close, from the change day, with a P-7 / FX-07 dated basis-change marker and no rewrite of past marks. This revisits the Phase 231 scope note under P-3 and P-14. A real mismatch still refuses by name, with no widened tolerance. `wallet_basis_mismatch` stays for a basis that truly diverges. If the haircut hypothesis holds, the stored open profit is corrected too. — **Reversibility:** one-way — it moves the key's return-series basis from the change day, and stored write-once marks (P-7) cannot be taken back.

### Supersedes the Phase 231 scope note
- The Phase 231 BYBITREADS smart-discuss note `[Anchor] Q: "Non-stable collateral coins in the derive anchor?" → Selected: "Out of the anchor, as the requirement scopes it to stable coins; … revisitable by a later phase"` (`231-CONTEXT.md`) is SUPERSEDED for Bybit by the founder's Q2 ruling above, from the change day on. The pins that encode the old note (`test_non_stable_collateral_stays_out_of_the_bybit_anchor` in `tests/test_upnl_venues.py`, and the Bybit half of the mixed-basis case in `tests/test_nav_marks_l4_read.py`) change in the fix plan, not in plan 01. The ROADMAP records this through the phase's records PR.

### Why fixing uta_wallet_mismatch alone is not enough
- After `uta_wallet_mismatch`, `nav_marks.build_mark_read` judges D-04 `wallet_basis_mismatch`. That check compares the mark's all-asset wallet with the derive's own stable-coin wallet (about [withheld] against about [withheld] for this key), so it would refuse the same key. Criterion 2 therefore needs the Q2 anchor change as well as the cause fix.

### Plan order
- Plan 01: the probe, tests and its ship PR. No fix code lands in plan 01.
- The fix plans (the cause fix, the BTC-in-anchor change with its basis-change marker, the open-profit correction if the haircut holds, and SC-3's re-read) are planned only after the probe output is back, by re-running plan-phase for 301.
- Plans run one after another, because disk is tight.

### Decided autonomously
- [Probe] Q: "Which file and pattern does the probe follow?" → Selected: "A new `analytics-service/scripts/utamark_probe.py`, modelled on `scripts/bybitreads_probe.py` and `scripts/bybit_upnl_probe.py`: `emit_record` over a closed key set and vocabulary, `assert_sanitized`, a read-only recording exchange view with a call ceiling, logging off for the run, failures by exception class only, and a one-line `deploy_fingerprint()`" — a new script file that no runtime path imports, deleted or rewritten at no cost.
- [Probe] Q: "How are the comparisons printed?" → Selected: "As signed relative differences and ratios rounded to 3 significant figures, e.g. (totalWalletBalance - ours) / ours, per-coin usdValue / (equity × ticker last), the implied BTC valuation ratio (Bybit's USD for the coin ÷ our USD for it), plus booleans and closed-vocabulary tokens; never an amount, id, symbol other than a closed coin class, or a timestamp finer than the run date" — output format of a one-shot script, no stored contract.
- [Probe] Q: "Which venue reads does it make?" → Selected: "Per active Bybit key: one `fetch_balance()` (UNIFIED), one `privateGetV5AccountInfo`, one `/v5/account/collateral-info`, the public `/v5/spot-margin-trade/collateral` tier list, and one `fetch_ticker` per held non-stable coin; GET only, each at most once" — read set of a script, changeable in review.
- [Probe] Q: "How does it run?" → Selected: "Once on the Railway backfill worker through a temporary start-command wrapper with the fingerprint check and an immediate restore, as Phase 231 plan 02 did (never `railway ssh`); the plan gives the main session the exact steps" — the established procedure, reversible by restoring the recorded start command.
- [Probe] Q: "Which gates need PROOF-01?" → Selected: "The redaction gate (a planted amount must be refused), the read-only gate (a write method must be unreachable) and the verdict logic (a haircut-shaped response, a collateral-off response, an index-shaped response and a matching response each give their own token)" — test design inside one PR.

### Claude's Discretion
- The probe's verdict vocabulary names, the exact record keys and the test layout.

</decisions>

## Probe outcome (2026-12-20, `301-PROBE-RESULT.md`, RUN_OK)

The probe (PR #1552) ran once on the Railway backfill worker. For id-17-BYBIT-1 (label k5) it printed `verdict=collateral_ratio_haircut`, `gate_outcome=uta_wallet_mismatch` and `twb_vs_ours_all=-0.0168`, and the gate replay reproduced the production refusal on the same snapshot.
- **The cause, measured.** Bybit's account-level `totalWalletBalance` is a collateral-weighted figure: the non-stable coin (BTC) enters it at its collateral value ratio. The implied haircut is 0.02, the tier table's is 0.02, and they differ by about 1e-13. Both tiered comparisons agree, and every untiered one disagrees.
- **Ruled out.** A collateral-switch exclusion is ruled out: both coins have margin collateral on and the user switch on. The USD-index basis is ruled out too: each coin is within 0.07% of our ticker pricing.
- **Bybit's coin-level figures are unweighted.** The coin-level `usdValue` sum matches `totalEquity` (`usd_sum_vs_total_equity` about 0).
- **The stored open profit is wrong too.** It is `totalEquity - totalWalletBalance`, so it carries the haircut: `equity_gap_not_perp_upl` is 0.0152 of equity. This is the founder's Q2 condition "If the haircut hypothesis holds, correct the stored open profit too".
- **Scope.** The four other Bybit keys are not eligible (revoked or disconnected) and were not read.

### Plan order, updated
- Plan 01 is complete: the probe has shipped and has run.
- The fix plans are planned now, from this outcome:
  - the cause fix to the `uta_wallet_mismatch` comparison, where a real mismatch still refuses by name and the tolerance is not widened;
  - the open-profit correction;
  - Q2's BTC-in-anchor change at the stored daily BTC close, with its P-7 / FX-07 dated basis-change marker and no rewrite of past marks. The BTC-in-anchor rule change is added to Phase 296 BOOKVIEW's list of basis-change markers through this phase's records.
- P-12: nothing here moves an MT5 figure; the phase is Bybit-only.

### Phase-agent decision at plan check (2026-12-20, W3; not a founder override)
- The BTC-in-anchor change applies in BOTH key mode and strategy mode. Q2 rules on "the key's anchor", per key. A key-mode-only change would give one key two anchors, which is the 287 inconsistency class.
- Measured on PROD 2026-12-20 (Supabase MCP, marker first): exactly one Bybit key is linked to a strategy, and it is id-17-BYBIT-1 itself.
- The strategy side gets no marker row, because FX-07's marker is the book's. The CHANGELOG names the change day instead.

### Phase-agent decisions at code review round 1 (2026-12-21; not founder overrides)
Sources: `301-REVIEW-FIX.md` (WR-01..04) and `301-SFH-FIX.md` (F1..F4). Every MEDIUM is fixed in the round.
- **Tighter usdValue check (WR-03, F2).** The check that Σ coin `usdValue` matches `totalEquity` gets its own tight tolerance. It no longer shares the $1 / 0.5 % wallet tolerance. Reason: the probe measured `usd_sum_vs_total_equity` at -6.59e-14 relative, so Bybit computes `totalEquity` as that sum. A loose check let a wallet-based `usdValue` through and stored an open profit about twice Bybit's. This tightens a check; it does not widen one, so it stays inside Q2's "no widened tolerance". A night that fails it refuses `uta_totals_unreadable` by name, which is safe; a wrong write-once mark is not. In the same spirit, `totalWalletBalance` gets a one-sided cap. It is collateral-weighted, so it can never exceed the unweighted wallet by more than the existing tolerance, and a reply where it does refuses `uta_wallet_mismatch`. This supersedes plan 02's "totalWalletBalance read for finiteness only" (known limit I1).
- **BTC priced at 0 (F1).** A BTC row with a non-zero quantity and an implied price of 0 makes the coin-level wallet unreadable. The zero-leg rule stays for other coins only.
- **The marker is also written from the found-stored-mark branch (WR-02, F4).** For Bybit it uses the stored mark's day. The upsert is idempotent and never moves an earlier day, so a failed first write is retried that same night. This supersedes plan 05's "a found stored mark writes none". A failed write logs at ERROR with the rule, the day and the error code, and goes to Sentry. Known edge, accepted: a deploy after the old worker already stored that night's mark dates the marker that day. For id-17-BYBIT-1 the old worker refused every night, so the edge cannot occur for it.
- **A missing close past the cutoff never judges the anchor on the stable-only sum (WR-01).** This applies when the key holds BTC. A key with stored marks takes the existing stale-mark carry, never `balance_error` or `dust`. A key with no stored mark is left out of the book BY NAME and never takes the book down (P-9). The fixer reuses an existing by-name null-anchor reason only if it proves the compose treats it as by-name and non-blocking for a non-MT5 key; otherwise it stops and reports. None exists on PROD (no never-marked BTC-holding Bybit key).
- **Logs carry the cause (F3).** Each `uta_totals_unreadable` cause logs a closed-vocabulary reason, with no coin symbol or amount. A close still missing past the cutoff logs once.
- **G10 is made able to fail (WR-04).** It gets a realized record on or before the mark day, and an assertion on the frozen base.

### Phase-agent decisions at code review round 2 (2026-12-21; not founder overrides)
Sources: `301-REVIEW-FIX-R2.md` (R2-WR-01, R2-WR-02) and `301-SFH-FIX-R2.md` (N1).
- **WR-01(b) is narrowed (R2-WR-01, option (a)).** The round-1 sentence "never takes the book down (P-9)" holds only while the book has another counted key. If a book's ONLY key is a never-marked BTC-holding Bybit key whose close is still missing past the cutoff, the compose has no anchored key, and that night the book shows the rebuilding panel with the key unnamed. This is the same handling MT5 already accepts for a book whose every key is left out (MR-FR-01). It lasts one night: the close lands and the key marks. No such key exists on PROD. The limit is recorded in the CHANGELOG and SUMMARY and pinned by a one-key compose test. Option (b) was not chosen: carrying the omitted key into the `compose_empty` refusal payload and rendering it on the rebuilding panel is new compose and frontend machinery. The founder may overrule this under P-9.
- **Every refusal exit of `_read_bybit_uta_mark` whose token has more than one cause logs a closed reason (N1, R2-WR-02; narrowed at round 3).** A token that names its one cause (`account_mode_unsupported`, `isolated_margin_unsupported`, `borrow_present`) and the reply-shape `balance_error` exits stay unlogged; round 3 rated that LOW (`301-REVIEW-FIX-R3.md`). This completes the round-1 F3 decision, which the fixer had applied to the coin-level causes only. The two `uta_wallet_mismatch` causes log separate reasons: `price_disagreement` and `total_wallet_above_coin_level`.

<code_context>
## Existing Code Insights

### Reusable Assets
- `scripts/bybitreads_probe.py` and `scripts/derivegaps_probe.py`: `ReadOnlyRecordingExchange`, `validate_record`, `emit_record`, `deploy_fingerprint`, the worker-side decrypt path.
- `scripts/bybit_upnl_probe.py`: `ReadOnlyBybitProxy`, ccxt's real `parse_balance` on a credential-free client, the `field-absent` discipline.
- `scripts/deribit_ground_truth.assert_sanitized`.
- `services/equity_reconstruction.py`: `_read_bybit_uta_mark`, `_price_wallet_totals`, `_drop_bybit_dust_unpriced`, `_BYBIT_UPNL_TOLERANCE_USD` / `_REL`.
- `services/nav_marks.py`: `build_mark_read` (the D-04 `wallet_basis_mismatch` arm), `MARK_REFUSAL_TOKENS`.
- `services/exchange.py`: `fetch_bybit_stable_wallet_with_status` (the derive's stable-coin anchor; the fix plan's target for Q2).

### Established Patterns
- Probes are research-first, read-only and counts- or ratios-only. Their output is pasted into a tracked `*-PROBE-RESULT.md` in a public repo.
- The run is orchestrator-owned: tooling PR merged, deployed commit fingerprinted, temporary start command, records read from the Railway log, the worker restored and verified.
- ccxt pin: `requirements.txt` has 4.5.89, while the main checkout's local venv has 4.5.85. The probe tests use ccxt's real `parse_balance` from the installed version.

### Integration Points
- None at runtime: plan 01 adds a script and its tests only.

</code_context>

<specifics>
## Specific Ideas

- The key is always named by its 287 label `id-17-BYBIT-1` in tracked text, never by its id.
- Overlaps to keep in view, not edited here: 289 BOOKAUM (BAUM-02, P-3 per key) and 300 OUTOFWINDOW. The 2026-12-01 USDT-to-BTC conversion may be what reads as id-17's `out_of_window_flow`; that link is an inference and was not measured.

</specifics>

<deferred>
## Deferred Ideas

- The fix plans, until the probe output is back (see Plan order).

</deferred>
