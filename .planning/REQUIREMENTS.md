# Requirements: Quantalyze, milestone v1.25 PORTFOLIO — a book with several keys you can trust

> ⭐ **v1.24 TIGHTEN closed 2026-12-19.** Its requirements are archived in `milestones/v1.24-REQUIREMENTS.md`. This file holds v1.25: the new PORTFOLIO requirements, the 14 requirements carried with Phases 155.2, 157, 228, 271 and 276, PROOF-01 (re-opened), and DOLLAR-01.

**Defined:** 2026-12-19
**Core Value:** Allocators act on Bridge recommendations and see whether those suggestions actually worked — and can model the impact of composition changes before they make them.
**Milestone goal:** A portfolio (the allocator book on My allocation) with several keys across venues shows correct AUM, performance, holdings and exposure (combined and per key) and risk, and stays correct when a key is removed.

**Sources:** founder rulings of 2026-12-19 (rulings 1-7 and F-1..F-10, recorded in `research/v1.25-CODEBASE-RESEARCH.md`), `research/SUMMARY.md` and its four inputs, and `milestones/v1.24-REQUIREMENTS.md` for the carried items. Where research found a premise that is unmeasured, the requirement carries **(verify at plan time: …)**.

## Founder decisions binding this milestone

- **P-1 Check and fix.** Each check is a phase; what it finds wrong is fixed inside v1.25 (founder 2026-12-19).
- **P-2 Real keys, added through the UI.** Checks use the founder's PROD keys, added at Profile → Exchanges in the founder's signed-in admin browser. An agent drives the browser and never types a credential. Keys are disconnected, not deleted, after a check unless the founder says otherwise. ⭐ **2026-12-20 (founder, "Run it fully yourself"):** the baseline (BASE-02) is run by an agent alone, against what each venue last reported to the service; the founder adds no keys and makes no venue check for it, since the PROD books already hold OKX, Bybit and MT5 (USD and BTC) keys.
- **P-3 AUM is capital, not exposure.** Per key, AUM = balance + unrealised PnL in USD, counted ONCE. Where a venue's equity field already includes unrealised PnL (MT5 equity, OKX `totalEq`, Bybit `totalEquity`), that field is used as it is. Derivative position notional never feeds AUM or its breakdown. The book's AUM is the book equity curve's last point.
- **P-4 FX (F-1).** EUR converts at the ECB reference fixing (`EXR.D.USD.EUR.SP00.A`), carried over weekends and TARGET holidays and stamped with its own fixing date. A day is incomplete only when no fixing is younger than about 4 days, or the fetch failed. Never a $1 fallback, never a silent drop.
- **P-5 EURR (F-2).** EURR is valued at the EUR rate every day, with a visible depeg warning naming the 2026-05-23/24 StablR exploit and the halted mint and redemption. The founder accepted that this can overstate AUM by the EURR balance. EURC and EURI are also valued at the EUR rate. EURR is no longer $1 anywhere, strategy side included.
- **P-6 Binance (F-3).** Every wallet counts: Spot, USD-M futures, COIN-M futures, Funding, Earn, and Portfolio Margin if used.
- **P-7 Past days (F-4).** Stored write-once NAV marks are not rewritten. The book names the date from which each new rule applies.
- **P-8 Options (F-5, F-10).** Deribit options legs are measured at market value (mark-to-market) in the book's returns and risk, and those figures are shown, not withheld. Options exposure is raw notional (contracts × underlying price).
- **P-9 Incomplete (F-7).** A missing price or FX rate for one key marks that day incomplete, naming the key. The AUM headline says so when the latest day is affected. It never puts the whole book into "rebuilding".
- **P-10 Delete (ruling 4, F-6, F-8).** A delete removes the credentials and keeps the key's history (a tombstone). The 2026-09-25 default stays: an unknown-identity key's history is excluded, and the delete dialog says so and offers the existing include switch. Deleting a key still linked to a strategy is refused with a message naming the strategy; disconnect stays available.
- **P-11 Per-key exposure (ruling 3).** Holdings shows exposure per key under the combined view.
- **P-13 Venue scope (founder 2026-12-20, "Deribit is not important, neither is Binance. That's for a different milestone").** v1.25 covers OKX, Bybit and MT5. Deribit- and Binance-specific work (Binance wallet scope, Deribit options at market value, options exposure, Deribit holdings, EURR) moves to a later milestone. P-5, P-6 and P-8 are kept as recorded rulings for that milestone and bind nothing in v1.25. A Deribit or Binance key already in a book is still counted under P-3 and is not made worse.
- **P-14 Every non-USD unit is converted (founder 2026-12-20).** MT5 and exchange accounts can be denominated in BTC as well as EUR; every non-USD unit converts to USD (BTC at the stored daily BTC close, EUR under P-4).
- **P-15 USD or EUR display (founder 2026-12-20).** The allocator can toggle the whole portfolio (AUM, breakdown, performance, holdings, exposure, risk) between USD and EUR, converted at the P-4 rate. ⭐ **Amended 2026-12-20 (founder, "Everything in EUR"):** the EUR view converts every money amount at the P-4 rate AND recomputes returns and risk on the EUR-valued series, so EUR/USD moves show in the EUR performance.
- **P-16 A proper design (founder 2026-12-20).** The portfolio screens get a designed layout (a UI-SPEC under `DESIGN.md`) before they are built, covering a book with one strategy and a book with several strategies.
- **P-17 What a strategy is (founder 2026-12-20, at roadmap approval).** Founder: "Several keys means several strategies.. for some, I can add dailies via CSV. Essentially, FIX bridge is not implemented. Or could be other exchange, so important." A strategy in the portfolio is one connected key or one CSV-dailies strategy, that is a strategy whose daily returns were uploaded as CSV. The CSV route covers a venue with no API or FIX bridge, another exchange for instance.
- **P-12 Carried phases.** 155.2, 157, 228, 271, 276 and 286 are carried from v1.24 unchanged, with their founder decisions below. The 155.2 freeze in `155.2-CONTEXT.md` binds any v1.25 change that moves an MT5 figure (FX-02, PERF-03). ⭐ **Widened 2026-12-20 (founder, "All MT5-moving changes wait"):** no change that moves any MT5 figure (AUM, holdings, performance, BTC or EUR conversion, annualisation) merges until 155.2 passes.

### Carried founder decisions (verbatim from `milestones/v1.24-REQUIREMENTS.md`; they bind the carried phases and PROOF-01)

- **V-1 Scope (founder 2026-12-06).** The founder approved the scope list in full and excluded FOUNDER OPS (`RESEND_API_KEY`, the Deribit/Zavara mandate reconciliation, the sFOX/Nautilus go-live) and every `[263-COMPOSITE-*]` entry: "keep them in todos but don't include in next milestone". See Out of Scope.
- **V-2 PROOF-01 applies to every v1.24 phase.** It carries over from v1.22's F-10, which extended it to v1.23. It is a success criterion of every v1.24 phase and is closed again at the v1.24 milestone audit.
- **V-3 The migration lane.** A merge that touches `supabase/migrations/**` applies to shared TEST first (`supabase-migrate.yml`, `apply-test`). PROD then auto-applies once `apply-test` succeeds. The founder removed the `Production` environment's human reviewer on 2026-09-23 ("it should just apply. I want to develop fast"; `CLAUDE.md`, Phase 164.4.2 correction). So:
  - every review a migration needs, including a clean `migration-reviewer` and `rls-policy-auditor` pass, happens before the merge;
  - an applied migration is never edited, only corrected forward by a new migration;
  - a new data-reading `DO`-block guard is refused at author time by `scripts/lint-migration-data-dependence.mjs`, with no opt-out marker;
  - if `apply-test` refuses, the remedy is to revert the merge, never to edit `supabase-migrate.yml`.
- **V-4 TODOS closure rule (founder decision 2026-11-14, `CLAUDE.md` "TODOS.md holds open work only").**
  - (a) LOW and INFO review survivors are recorded in the phase's own `REVIEW.md` and are never booked in `TODOS.md`.
  - (b) Every phase ship deletes the `TODOS.md` entries it closed, in the same PR, and names them in its CHANGELOG entry. Ticking `[x]` or adding a "CLOSED" paragraph is not enough. A pointer in `CLAUDE.md`, a runbook or a test that cites a closed id is fixed in the same PR.
  - A test or script that reads `TODOS.md` to keep an entry alive is the wrong shape.

**Carried with Phase 155.2 and still binding (verbatim from `milestones/v1.18-REQUIREMENTS.md`):**

**Accounts in scope (founder 2026-11-13):** MM2, MM3, FX-AI_V. Labels only; no login, server or amount appears in this public repo.

- D-A **Pre-mark history: "Accept, judge closed P&L".** Days before a key's first stored NAV mark `S` are realized (closed-balance) basis by design (NAVMTM D-09, no backfill). They are judged against the terminal's closed-trade balance history (Gate A). The open-P&L-included 1% applies to days from `S` on (Gate B). The harness measures and reports the gap; it never invents marks.
- D-B **The 1% is "return gap, in points":** `|ΔE_ours − ΔE_oracle| / E(window start)`, checked separately for cumulative return, start level and end level, held in ONE named constant `MT5_PARITY_TOLERANCE = 0.01`.
- D-C **Statements: the founder gets broker statements** for these accounts and provides them in the session. They are the historical-equity oracle (month-end and/or daily).
- D-D **Clock read: "Allow narrow read".** One named, tick-time-only `Mt5Client` method is admitted; the forbidden list in the contract test stays, and the exception is pinned by a test (precedent `terminal_info`, 153.3/D-31).
- D-E **Weekend reading: "Yes, this weekend".** The founder reads frozen terminal Balance/Equity for each account on Sat 2026-11-14 or Sun 2026-11-15 (the Friday 2026-11-13 close), as one Gate B edge.
  - ⛔ **AMENDED 2026-11-22 (founder ruling, "Accept 11-20 as the edge"):** the D-E edge is the Fri 2026-11-20 frozen close, read from the terminal on Sun 2026-11-22 for MM2, MM3 and FX-AI_V. For this edge only, the Gate B window runs to 2026-11-20, past the 2026-11-19 run day. The 11-13 close is read from the daily statement instead. The text above is kept as lineage.
- Settled 2026-08-14 and unchanged: the measurement window ends before the run day.

**References in the carried text.** `F-2` (no composites) and `F-10` (two milestones) are v1.22 founder decisions, defined in `milestones/v1.22-REQUIREMENTS.md` and restated in `milestones/v1.23-REQUIREMENTS.md`. `L4097` is a `TODOS.md` entry with no id of its own, named by its start line in `TODOS.md` at commit `57bc06f2c` (`git show 57bc06f2c:TODOS.md`).

Rulings still open are marked **(founder ruling at plan time)** on the requirement they touch. Each such requirement is written so it can be met either way. None is answered here.

## v1.25 Requirements

### Milestone-wide

- [ ] **PROOF-01**: Every gate a v1.22 requirement relies on is proven able to fail. It goes RED on pre-fix code, or on a neutered copy, with the expected named arm as the first failure. The file is then restored from a byte backup (`cp` back, `cmp` against the backup; never `git checkout`, `restore` or `stash`) and goes GREEN again. The neuter edit, the command, the RED line and the GREEN line are recorded verbatim in the plan SUMMARY. A new SQL gate arm also carries `RED-UNDER:` / `RED-UNDER-M:` twins and lists its migration in `RED-UNDER-SETUP`. A loosened tolerance, re-pinned values, a new skip or ledger line, an edit to an applied migration, a mutation waiver or drift made blocking is never a close. This requirement belongs to no single phase: it is a success criterion of every v1.22 phase and is closed at the milestone audit. By F-10 it is also a success criterion of every v1.23 phase, and is closed again at that milestone's audit.

⭐ **Re-opened for v1.25 on 2026-12-19.** It is a success criterion of every v1.25 phase, applied to the gates each v1.25 requirement relies on, and is closed again at the v1.25 milestone audit.

### Baseline — BASE

- [x] **BASE-01**: The founder's book holds keys on OKX, Bybit and MT5 (a USD account, plus a EUR or BTC account where one exists), added through Profile → Exchanges under P-2, so that it holds several strategies.
- [x] **BASE-02**: A dated reconciliation table records, before any fix, the figure each surface shows (key list balance, AUM, Holdings, Overview performance, Risk, factsheet) for each key and for the book, against the venue's own reading.
- [x] **BASE-03**: The baseline also measures each MT5 key's broker credit, which wallets hold funds on each venue, and whether account identity is stamped before a second key on the same venue is added.

### Book AUM — BAUM

- [x] **BAUM-01**: The allocator sees one AUM figure on My allocation, equal to the book equity curve's last point.
- [x] **BAUM-02**: Each key's contribution follows P-3 on every venue in scope (OKX, Bybit, MT5). An oracle test with a leveraged perp, whose notional is far above the account's equity, leaves AUM equal to equity. A second oracle test proves unrealised PnL is never counted twice.
- [x] **BAUM-03**: The allocator sees a per-key AUM breakdown that sums exactly to AUM, including a row for any key that has no holdings rows. Departed and excluded keys appear in a separate "Not in AUM" list, each with its reason.
- [x] **BAUM-04**: A key's balance in the key list agrees with its contribution to the book. (verify at plan time: research found MT5 keys whose key-list balance disagrees with the book.)
- [x] **BAUM-05**: When a key's unrealised-PnL read fails and only a wallet balance is available, its AUM basis is named on the key, never silently wallet-only.

### Units and FX — FX

- [x] **FX-01**: The ECB EUR/USD fixing is stored daily by its own refresh job, with history backfilled, following P-4.
- [ ] **FX-02**: A non-USD MT5 or exchange account (EUR or BTC denominated) is converted to USD under P-14 and counts in AUM, performance and risk.
- [ ] **FX-03**: Non-USD balances on exchanges (EUR fiat and euro stablecoins such as EURC and EURI) are converted at the EUR rate, never taken as $1.
- [ ] **FX-04**: OKX coin-margined (inverse) positions and BTC-native keys are valued in USD, never as coin amounts in USD columns.
- [ ] **FX-05**: MT5 accounts denominated in USDT or USDC are included in the holdings poll.
- [ ] **FX-06**: A day with a missing price or rate for one key is marked incomplete under P-9.
- [ ] **FX-07**: Each rule change in this milestone (AUM basis, EUR and BTC conversion) is shown on the book as a dated basis-change marker under P-7.
- [ ] **FX-08**: The allocator can toggle the portfolio between USD and EUR under P-15; every figure on the portfolio screens follows the toggle.

### Performance — PERF

- [ ] **PERF-01**: The allocator sees one performance series for the book; the Overview glance and the factsheet agree.
- [ ] **PERF-02**: Annualisation follows the legs: any crypto leg means 365, a pure MT5 book means 252.
- [ ] **PERF-03**: The factsheet's freshness stamp shows when the book was actually computed, never the page's load time.

### Holdings, exposure and risk — EXPO

- [ ] **EXPO-01**: Holdings shows exposure per key under the combined exposure (P-11).
- [x] **EXPO-02**: No exposure figure feeds AUM or its breakdown.
- [ ] **EXPO-03**: Risk decomposition and correlation weight each key by its USD level in the book, so a key with no holdings rows is weighted by its capital, not 0.
- [ ] **EXPO-04**: Departed keys' holdings do not count in current holdings or exposure, and the over-time charts follow the same rule.

### Key lifecycle — KEY

- [ ] **KEY-01**: Disconnecting, deleting or reconnecting a key recomputes the book, and the page says when the new figures will appear.
- [ ] **KEY-02**: A delete follows P-10: credentials removed, history kept, the dialog stating it, the unknown-identity default kept with the include switch offered.
- [ ] **KEY-03**: Deleting a key that is still linked to a strategy is refused with a message naming the strategy; disconnect stays available.
- [ ] **KEY-04**: One account behind several keys, including departed keys with unknown identity, is never counted twice in AUM, holdings or exposure.
- [ ] **KEY-05**: An end-to-end test covers adding, disconnecting, reconnecting and deleting a key, and checks the book after each step.

### Portfolio design — DESIGN

- [x] **DESIGN-01**: The portfolio screens (AUM and breakdown, performance, holdings and exposure, risk, the USD/EUR toggle, key removal) have an approved UI-SPEC under `DESIGN.md` before they are built (P-16).
- [ ] **DESIGN-02**: A book with one strategy and a book with several strategies both read correctly; with several, each strategy's contribution to AUM, performance and exposure is visible. ⭐ **Amended 2026-12-20 (P-17):** a strategy is one connected key or one CSV-dailies strategy, and the design covers both kinds, including a CSV-dailies strategy that carries no capital figure and no holdings.

### CSV strategies — CSV

- [ ] **CSV-01**: A strategy added from uploaded daily returns (CSV) is part of the portfolio alongside key-based strategies: it counts in performance, risk and the per-strategy breakdown, and in AUM where it carries a capital figure; where it carries none, the breakdown names it as 'no capital figure' rather than dropping it. (verify at plan time: whether an allocator book can hold a CSV-dailies strategy today; csv_daily_returns carries strategy_id XOR api_key_id.)

### Founder acceptance — UAT

- [ ] **UAT-01**: On the deployed build, the founder confirms that their real book's AUM, performance, holdings, exposure and risk match the venues, and still do after one key is disconnected and reconnected.

### Access scope — DOLLAR

- [x] **DOLLAR-01**: A signed-in user who is neither the owner nor an allocator cannot read a published strategy's `aum` or its three dollar-valued analytics blobs, while the owner and an allocator still can. (covers: 285.1-AUTHENTICATED-DOLLAR-READ)

## Carried from v1.24

⭐ **Carried into v1.25 PORTFOLIO, 2026-12-19** (founder ruling: "Close now, carry 6 over (Recommended)"). The requirements below keep their ids and text, verbatim from `milestones/v1.24-REQUIREMENTS.md`. Phase 286 WRITERS carries no requirement id.

### Carried: MT5 verification (Phase 155.2)

- [ ] **MT5-07**: Rendered performance matches an external oracle within `MT5_PARITY_TOLERANCE` as defined in D-B: Gate A (pre-`S`, closed-trade balance basis) against the terminal's All-History export, and Gate B (from `S`, open P&L included) against broker statements and the weekend reading (D-C, D-E), over windows that end before the run day.
- [ ] **MT5-08**: The verification runs against the live funded accounts MM2, MM3 and FX-AI_V, with the founder at the terminal on a trading day; a demo, the v1.15 soak account or a weekend-only run does not satisfy it (the weekend reading is an edge input, not the run).
- [ ] **MT5-09**: Every surface that renders strategy performance shows the same, correct MT5 numbers for these accounts. ⚠️ Re-mapped 2026-11-13: the portfolio PDF (retired in Phase 195 TRIM) and `scenario-blend-panels.ts` (deleted) are dropped; the current surface list is fixed at discuss-phase, cited by symbol.
- [ ] **MT5-10**: Every surfaced discrepancy is fixed within the milestone at its root, wherever it lives, including shared backbone money-math (uncapped, founder decision 2026-08-14); a difference passes only if within tolerance, consistently withheld on every surface, or in a named bucket with a recorded founder ruling.
- [ ] **MT5-15**: The `complete_with_warnings` / data-quality flags carried by these accounts are read from stored data and each is eliminated, or understood and accepted in writing.
- [ ] **MT5-GOAL-01** *(umbrella acceptance, no implementation of its own)*: An MT5 strategy is usable end-to-end by the allocator who uploaded it (ingests, projects in a scenario, factsheet viewable), confirmed live by the founder.

### Carried: founder confirmations (Phase 157)

- [ ] **FCONF-01**: The founder confirms the 2026-08-04 wizard restart is gone: with a live draft, `+ Strategy` shows the resume banner and Resume lands on the draft's step.
- [ ] **FCONF-02**: The founder sees the amber `wizard-sync-recomputing` block render as specified (heading, no red envelope, no metric numbers).
- [ ] **FCONF-03**: The founder sees the four 153.7 copy members render in a real wizard, with NO Retry control on `SEAM_INTERNAL_FAULT`.
- [ ] **FCONF-04**: `MT5_SPIKE_INVESTOR_PASSWORD` is rotated after the session's live reads, and gate 1 (all three keys sync `complete`) is re-checked afterwards.

### Carried: honest connect answers (Phase 228)

- [ ] **CONN-02**: Reconnecting an MT5 account with a rotated or mistyped password gets a named answer that matches what was stored. Validating and storing the new password, or refusing by name, is a founder ruling at plan time. (covers: L4097)
- [ ] **CONN-04**: `KEY_ORPHANED` copy tells an allocator-role owner which key to Disconnect. The archived-composite case is out (F-2). (covers: 167.1.2-ORPHAN-COPY-FIX)

### Carried: OKX robustness (Phase 271)

- [ ] **VROB-05**: `ARCHIVE_BALCHG_IS_CCY_AMOUNT = True` (Phase 264, `analytics-service/services/okx_transfer_flows.py`) is measured against a live OKX bills-archive transfer bill. That means a funding-to-trading transfer inside the 93-day bills reach, read through a read-only path. The verdict is recorded with its date. If the assumption is false, the transfer amounts are corrected at their root with a test that fails first. A recorded "no transfer in reach yet" reading keeps the requirement open; it does not close it. (covers: v1.23 audit tech debt, Phase 264; no TODOS entry)

### Carried: missing venue data (Phase 276)

- [ ] **VDATA-03**: An MT5 broker server is learned on its first successful validation, instead of being hand-listed in `MT5_KNOWN_SERVERS`. The work builds on branch `feat/164.6.6.3.6-mt5serverlearn` (CONTEXT, RESEARCH, plan 01 and gate protocol S0-S9). The criterion-1 gate, a founder-run headless-resolution measurement on the founder's MT5 accounts, passes first. (covers: 164.6.6.3.6-MT5SERVERLEARN-NEXT-MILESTONE)

## Future Requirements

- **MTWEDGE-01**, **LATENT-01**, **LATENT-02**, **Per-server clock**, **Timeout findings #8 and #10**: carried unchanged from `milestones/v1.24-REQUIREMENTS.md` Future Requirements.
- **Deribit and Binance in the book (P-13, later milestone):** Binance wallet scope (P-6, was LATENT-01), Deribit options at market value and options exposure as raw notional (P-8), Deribit holdings and its AUM row, EURR at the EUR rate with a depeg warning (P-5).
- **MT5 broker credit (F-9):** whether credit counts as capital is ruled only if BASE-03 measures a nonzero credit.
- **Money-weighted return as a second lens:** the stored Modified Dietz and MWR scalars look implausible on Deribit-heavy books; not surfaced in v1.25.

## Out of Scope

| Item | Reason |
|------|--------|
| Deribit- and Binance-specific work | P-13: a later milestone (see Future Requirements) |
| Rewriting stored NAV marks for past days | F-4 / P-7: basis-change markers instead |
| A paid or keyed FX API | F-1: ECB fixing, keyless |
| A public "verified" badge or advertising MT5 | MT5 is not advertised until Phase 155.2 passes (carried from v1.18) |
| Using our own gateway read as an MT5 oracle; spreading open P&L back over pre-mark history; widening the 1%; hardcoding a server offset | Carried from v1.18 and binding on 155.2 (D-A, D-B, MT5-06) |
| LOW and INFO review survivors | V-4 (a): they live in each phase's `REVIEW.md`, never in `TODOS.md` |
| Rewriting git history to remove committed credentials | Cannot reach clones or caches; declined under SEC-02 (2026-08-26) |

## Traceability

Filled by the roadmap on 2026-12-20. Status cells stay a bare `Pending`, because `phase complete` flips only an exact `Pending`, `In Progress` or `Gaps Found`.

| Requirement | Phase | Status |
|-------------|-------|--------|
| PROOF-01 | Every v1.25 phase (re-opened for v1.25 on 2026-12-19; closed at the milestone audit; closed for v1.22, v1.23 and v1.24 at their audits) | Pending |
| MT5-07 | Phase 155.2 (v1.25) | Pending |
| MT5-08 | Phase 155.2 (v1.25) | Pending |
| MT5-09 | Phase 155.2 (v1.25) | Pending |
| MT5-10 | Phase 155.2 (v1.25) | Pending |
| MT5-15 | Phase 155.2 (v1.25) | Pending |
| MT5-GOAL-01 | Phase 155.2 (v1.25) | Pending |
| FCONF-01 | Phase 157 (v1.25) | Pending |
| FCONF-02 | Phase 157 (v1.25) | Pending |
| FCONF-03 | Phase 157 (v1.25) | Pending |
| FCONF-04 | Phase 157 (v1.25) | Pending |
| CONN-02 | Phase 228 (v1.25) | Pending |
| CONN-04 | Phase 228 (v1.25) | Pending |
| VROB-05 | Phase 271 (v1.25) | Pending |
| VDATA-03 | Phase 276 (v1.25) | Pending |
| BASE-01 | Phase 287 (v1.25) | Complete |
| BASE-02 | Phase 287 (v1.25) | Complete |
| BASE-03 | Phase 287 (v1.25) | Complete |
| DESIGN-01 | Phase 288 (v1.25) | Complete |
| BAUM-01 | Phase 289 (v1.25) | Complete |
| BAUM-02 | Phase 289 (v1.25) | Complete |
| BAUM-03 | Phase 289 (v1.25) | Complete |
| BAUM-04 | Phase 289 (v1.25) | Complete |
| BAUM-05 | Phase 289 (v1.25) | Complete |
| EXPO-02 | Phase 289 (v1.25) | Complete |
| FX-01 | Phase 290 (v1.25) | Complete |
| FX-02 | Phase 291 (v1.25) | Pending |
| FX-03 | Phase 291 (v1.25) | Pending |
| FX-06 | Phase 291 (v1.25) | Pending |
| FX-04 | Phase 292 (v1.25) | Pending |
| FX-05 | Phase 292 (v1.25) | Pending |
| EXPO-01 | Phase 292 (v1.25) | Pending |
| EXPO-04 | Phase 292 (v1.25) | Pending |
| PERF-01 | Phase 293 (v1.25) | Pending |
| PERF-02 | Phase 293 (v1.25) | Pending |
| PERF-03 | Phase 293 (v1.25) | Pending |
| EXPO-03 | Phase 293 (v1.25) | Pending |
| KEY-01 | Phase 294 (v1.25) | Pending |
| KEY-02 | Phase 294 (v1.25) | Pending |
| KEY-03 | Phase 294 (v1.25) | Pending |
| KEY-04 | Phase 295 (v1.25) | Pending |
| KEY-05 | Phase 295 (v1.25) | Pending |
| FX-07 | Phase 296 (v1.25) | Pending |
| FX-08 | Phase 296 (v1.25) | Pending |
| DESIGN-02 | Phase 296 (v1.25) | Pending |
| DOLLAR-01 | Phase 297 (v1.25) | Complete |
| UAT-01 | Phase 298 (v1.25) | Pending |
| CSV-01 | Phase 299 (v1.25) | Pending |

**Coverage:**
- v1.25 requirements: 48 in all = 1 milestone-wide (PROOF-01) + 14 carried from v1.24 + 33 new.
- Carried from v1.24: 14, mapped to 5 phases: 155.2 (MT5 6), 157 (FCONF 4), 228 (CONN 2), 271 (VROB 1), 276 (VDATA 1). 286 WRITERS is carried with no requirement id.
- New: 33 = BASE 3, BAUM 5, FX 8, PERF 3, EXPO 4, KEY 5, DESIGN 2, CSV 1, UAT 1, DOLLAR 1. CSV-01 was added on 2026-12-20 at the founder's roadmap approval (P-17).
- New, mapped 2026-12-20: 33, to 13 phases (287–299): 287 BOOKBASELINE (3), 288 BOOKDESIGN (1), 289 BOOKAUM (6), 290 FXRATES (1), 291 FXCONVERT (3), 292 KEYHOLDINGS (4), 293 BOOKPERF (4), 294 KEYREMOVAL (3), 295 COUNTONCE (2), 296 BOOKVIEW (3), 297 DOLLARREAD (1), 298 BOOKUAT (1), 299 CSVBOOK (1).
- Mapped by topic, not by id prefix: EXPO-02 (no exposure feeds AUM) sits with the AUM it guards in 289; FX-04 and FX-05 (holdings valuation) sit with Holdings in 292; EXPO-03 (risk weights) sits with the book series in 293; FX-07, FX-08 and DESIGN-02 sit in 296, after every screen phase, because each can only be checked across all of them. 288 delivers DESIGN-01, the approved spec, and every screen phase builds its own one-strategy and several-strategy states to it.
- 299 CSVBOOK carries CSV-01 on its own. It follows 288, 289 and 293 and comes before 298 BOOKUAT, and 296 BOOKVIEW also follows it, because DESIGN-02 now covers CSV-dailies strategies.
- Mapped to phases: 47 of 47 phase-mappable (PROOF-01 is milestone-wide), across 18 phases. Unmapped: 0 ✓.

---
*Requirements defined: 2026-12-19. Traceability filled by the roadmap: 2026-12-20.*
