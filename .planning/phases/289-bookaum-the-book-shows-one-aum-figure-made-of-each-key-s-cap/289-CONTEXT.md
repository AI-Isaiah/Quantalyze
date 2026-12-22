# Phase 289: BOOKAUM — the book shows one AUM figure made of each key's capital, and its breakdown adds up to it - Context

**Gathered:** 2026-12-20
**Status:** Ready for planning

<domain>
## Phase Boundary

The allocator sees one AUM figure on My allocation, equal to the book equity curve's last point (P-3: per key, balance plus unrealised PnL in USD, counted once, never a derivative notional). The per-key breakdown comes from the same compose run that writes the curve, and its sum is asserted before the row is written. Holdings become exposure only: the holdings sum (`bookEquityUsd`, "Allocation equity") stops standing as AUM. A key whose unrealised-PnL read failed shows its AUM basis by name. The MT5 `account_info` credit field is stored in the holdings poll's raw payload for every MT5 key (founder ruling 2026-12-20, "Yes, store it (Recommended)"). Requirements: BAUM-01..05, EXPO-02, and PROOF-01.

The phase ships as **two PRs**, in this order:

1. **Backend PR (compose and poll, Python only).** The per-key AUM terminals in the compose payload with the sum asserted before the write; per-key priced-through for every key; the named AUM basis per key (BAUM-05); the per-venue equity basis checks under P-3 with the leveraged-perp and no-double-count oracle tests (BAUM-02); the MT5 credit field stored. Every field is additive, so a reader that does not know it is unaffected, and no displayed figure moves.
2. **UI PR (TypeScript readers), built to the approved 288 UI-SPEC.** S1 AUM headline, S2 AUM by strategy, S3 Not in AUM, S9 Profile → Exchanges key row (BAUM-04), and the re-pointed rows G1, G2, G4 and G5 (EXPO-02). It moves displayed MT5 figures (the AUM headline of a book holding MT5 keys, and the MT5 key-list balance), so under P-12 (widened 2026-12-20) it is kept green and held until 155.2 passes.

Not in this phase: EUR values and the toggle (290, 291, 296), contribution YTD (293), CSV rows (299), tombstones and recompute notes (294), same-account dedupe (295), the Bybit anchor and the Bybit mark refusal (301, running in parallel).

</domain>

<decisions>
## Implementation Decisions

### Binding sources (quoted, not restated)
- P-3, P-12 (widened 2026-12-20, "All MT5-moving changes wait"), P-13 (OKX, Bybit and MT5 only; a Deribit or Binance key already in a book is still counted under P-3 and is not made worse) and P-7 in `.planning/REQUIREMENTS.md` bind this phase.
- The ROADMAP's Phase 289 section, including its "155.2 freeze" note and its "Founder ruling 2026-12-20 (287 FINDINGS Q1)" note, binds this phase.
- `287-FINDINGS.md` FIND-01, -02, -03, -04, -05 (key-list date half), -08, -09 and -13 are routed here.
- The 288 UI-SPEC (founder approval 2026-12-20, "Design approved", relayed by the coordinator; approved copy on branch `phase-288-bookdesign` until 288's PR lands) is the UI contract. Its § Corrections R1, R2, R3, R6 and R7, §S1, §S2, §S3, §S9 and § Superseded rows G1, G2, G4 and G5 are the parts 289 builds.

### PR split and the 155.2 freeze
- Two PRs, backend first, then UI. The compose change ships before the TypeScript reader because the payload fields are additive (ROADMAP 289 goal). — **Reversibility:** costly — a TS reader merged before its payload exists reads absent fields on every stored row until the next daily recompute.
- The backend PR must move no displayed figure. Any change that would alter a stored anchor, a curve value or an existing payload field is out of the backend PR. If research finds one is needed, it is booked into the UI PR (held) or reported, never slipped into the backend PR.
- The UI PR moves MT5 figures and is held under P-12 until 155.2 passes. It is opened, kept green, and not merged.

### The per-key AUM terminal (BAUM-01, BAUM-03)
- The compose payload gains a per-key list of terminals: for each key that holds a level on the curve's last day, its USD level on that day, its priced-through date and its AUM basis. The sum of the terminals equals the curve's last `equity_usd` exactly (within float rounding of a sum), asserted inside the compose before the payload is returned, so the job never writes a row whose breakdown disagrees with its curve. — **Reversibility:** costly — the field is a persisted JSONB contract the UI PR reads; renaming it after the UI ships needs both sides and every stored row is rewritten only at the next recompute.
- A key absent from the curve's last day is not a terminal: a key left out by name (`unpriced_native_keys`, `no_capital_exited_keys`, `failing_key_exits`, a null-anchor reason) keeps its existing named list, which the UI already reads (§S2 incomplete row, §S3).
- No UI sums `key_inputs` rows (288 R1).

### The named AUM basis (BAUM-05, FIND-04)
- **Priced through, read for a carried key (orchestrator, 2026-12-20, after research).** Every terminal has a level on the curve's last day L, so a literal reading of 288 §S2 gives L for every row. The field is therefore the key's own last replayed day: the last day its own series has a level, not counting a carry-forward. For a key that is not carried it is L. The reading day stays the separate field above. Reported to the coordinator as an interpretation of approved copy.
- **S3 sources from the same compose run (orchestrator, 2026-12-20, after research).** The `equity_curve` payload does not carry `anchor_null_reason` today, and no dashboard reader reads `key_inputs`. The backend PR adds an additive list of keys the compose received and left out by an anchor reason (dust, nonpositive, balance_error, nonfinite, flow_drop, native_unit, native_unpriced), built from the `null_anchor_reasons` the compose already receives, so S3 reads one row. It moves no figure. — **Reversibility:** costly — a persisted payload field.
- **Orchestrator rulings after pattern mapping, 2026-12-20.** (a) The anchor arm is derived once from the FINAL `_anchor_mark` (None means the live read; otherwise its `mark_day` against the label day), never at the assignment sites, so a Bybit live read can never be named account equity. A native-unit or native-unpriced key gets no terminal and no basis. (b) The reading day follows the three cases above (stored mark day, the live read's label day, the native key's realized terminal day). (c) A Binance live read is named `wallet_only`, because it is one (USDT coin, realized); Deribit and sFOX carry basis null ("not recorded"), out of scope under P-13 and not made worse. (d) G7 (the S3 moves of `allocation.unpriced-whole` and the failing-key entries, with the old mounts removed) belongs to 289's UI PR, because S3 is 289's. (e) `lib/add-allocation.ts` follows G5 in the UI PR. (f) A departed key whose end day equals the curve's last day has a terminal and shows in S2 only. (g) The terminal field `priced_through` lives in the `equity_curve` row and does not clash with the native-key `key_inputs` field of the same name; the plan says so. (h) Oracle A must read the real OKX position notional field name from the OKX v5 docs and a recorded response shape before its neuter is written; an `[ASSUMED]` field name is not a gate that can fail.
- After deploy, `basis` and `reading_day` are null on a key until that key's next derive writes its `key_inputs`; the UI reads null as "not recorded", never as account equity.
- **Two dates per terminal (corrected 2026-12-20 after the 289 UI research, OI-3; the approved 288 spec outranks the autonomous answer this file first carried).** (1) Priced through, exactly as 288 §S2 defines it: "The last day the strategy has a value in the composed series." (2) The reading day: the day of the venue reading the terminal's level rests on (the stored mark's day for a mark-based anchor, so a carried older mark shows its older day; the derive's read day for a live-read anchor; the realized terminal day for a native BTC key). The reading day is the `{day}` of the wallet-only basis lines and the S9 `as of {day}`, and it is how FIND-04's carried mark is named. — **Reversibility:** costly — both are persisted payload fields the UI PR reads.
- Each terminal carries a basis token: account equity (balance plus unrealised PnL, the venue field used as it is) or wallet-only (only a wallet balance was available, so open PnL is not in it), with the day of the reading it rests on. The 288 copy for both is fixed (§S2 strategy cell, §S9). — **Reversibility:** costly — the token set is a persisted contract read by the UI.
- The Bybit anchor itself is not changed here. Phase 301 owns the Bybit anchor (BTC counted) and the Bybit mark refusal. 289 only names the basis the anchor already has.

### Per-venue equity basis under P-3 (BAUM-02, EXPO-02)
- The per-venue rule names each venue's equity field and whether it already includes unrealised PnL: MT5 `equity`, OKX `totalEq`, Bybit `totalEquity`. The checks pin that the anchor read for OKX and MT5 is that field, and that no position notional or holdings sum reaches an anchor or a terminal.
- Two oracle tests, required by BAUM-02: a leveraged perp whose notional is far above the account's equity leaves AUM equal to equity; and unrealised PnL is never counted twice.
- A Deribit or Binance key already in a book keeps its current anchor path and is counted under P-3 as today (P-13); nothing here makes it worse.

### MT5 credit (founder ruling 2026-12-20, 287 FINDINGS Q1, Option A)
- The holdings poll stores the `account_info` credit field in the MT5 row's raw payload for every MT5 key. No reader uses it, and it feeds no figure. Any use of credit in AUM is an MT5-moving change under the freeze and is not part of this phase. — **Reversibility:** costly — once stored, rows carry it; removing it later is harmless but the read path into the gateway facade is a contract.

### Decided autonomously
- [Terminal] Q: "What happens when the terminal sum disagrees with the curve's last point?" → Selected: "The compose raises a named structural error carrying counts only, no USD figure, so no row is written; this matches the module's existing regression-canary rule (raise if exclusive_fill ever fires)" — the check is a few lines in a pure function and can be changed to a degrade reason later without any stored-data change.
- [Terminal] Q: "Field names" → Selected: "Planner's choice, written once in the plan and read by name in both PRs; snake_case beside the existing payload keys" — not merged yet, so renaming costs nothing before the backend PR lands.
- [Tests] Q: "Where do the oracle tests live?" → Selected: "analytics-service pytest, one fixture book per venue (OKX, Bybit, MT5) through the pure compose and the venue parse functions, never a live venue call" — test-only.
- [Gates] Q: "PROOF-01 neuter for each new gate" → Selected: "byte backup, neuter, RED with the named arm first, `cp` back, `cmp`, GREEN, recorded verbatim in the plan SUMMARY" — repo rule, no choice.

### Claude's Discretion
- How the UI PR is broken into plans (S1+S2, S3, S9, re-pointed rows), as long as each plan builds to the 288 spec's text and its states.

</decisions>

<code_context>
## Existing Code Insights

### Reusable Assets
- `analytics-service/services/allocator_equity_compose.py` `compose_allocator_equity`: pure; holds every key's replayed level and writes `curve`, `returns`, `inputs`, `unpriced_native_keys`, `no_capital_exited_keys`, `failing_key_exits`. The terminals belong here.
- `analytics-service/services/job_worker.py` anchor epilogue (`_anchor_null_reason` ladder, `_anchor_mark`, `_key_inputs_payload` with `anchor_usd`, `anchor_null_reason`, `anchor_asof`, `venue`): the anchor is the stored NAV mark for the label day, else the last stored mark, else the live read.
- `analytics-service/services/exchange.py` `fetch_account_equity_and_upnl_usd`: OKX reads `totalEq` and `upl` with `upnl_unreadable`; Bybit and Binance live reads are realized-basis wallet balances with a structural 0.0 wedge.
- `analytics-service/services/equity_reconstruction.py`: the Bybit UTA mark reads `nav_usd = totalEquity`, `open_pnl_usd = totalEquity - totalWalletBalance`.
- `analytics-service/services/allocator_positions.py` `_fetch_mt5_account_rows`: the MT5 row's `raw_payload` is `{"currency", "equity", "balance"}`, built from `account_info()`.

### Established Patterns
- Additive optional payload fields with no version bump (167.1.2.2 D-15 precedent in `_key_inputs_payload`).
- No USD magnitude in a log or a raise string (T-115-05).
- mypy strict in CI; pytest only from `analytics-service/`.

### Integration Points
- TS reads the display row through `src/lib/queries.ts` (`MyAllocationDashboardPayload`, `derivedCurveComputedAt`, `extractTrustworthyDerivedSeries`).
- `bookEquityUsd` (`allocations/lib/book-figures.ts`) feeds the glance cell, the Positions header, the dust denominator and the `AddAllocationFlow` share line (288 R7); all four are re-pointed in the UI PR.
- Profile → Exchanges `ExchangeConnection` / `balanceSegment()` reads `api_keys.account_balance_usdt` and friends at HEAD (288 §S9).

### Notes for research and planning (orchestrator, 2026-12-20)
- The basis token cannot be derived in the pure compose: it does not know whether an anchor came from the stored mark for the day, an older carried mark, or the live read. It is written in the `job_worker` anchor epilogue into `key_inputs` and carried through to the terminal. Research builds the venue by read-path table from code, with a venue doc quote per field (OKX, Bybit and MT5 API docs), and says whether OKX can ever be wallet-only.
- The BAUM-02 oracles must be able to fail: a compose test handed ready-made anchors never sees a notional. Route the leveraged-perp and the no-double-count tests through the venue read or parse functions and the epilogue with a fixture venue response.
- Build the terminals from the same per-key levels the curve sums, never from `anchors_by_key`. Say how `k#holeN` segment units and departed keys fold into one key's terminal. A new raise means no nightly row: run the whole existing compose suite, and treat any fixture that trips the assertion as a design finding, not a fixture to patch.
- "Additive" is a claim to verify: grep Python tests and the TS readers for exact key-set or strict-schema checks on the `equity_curve` payload, the `key_inputs` payload and the MT5 `raw_payload`. Confirm `mt5_client`'s `_materialize` passes `credit` through; store "not reported" when it is absent, never 0.0.
- The backend PR does not touch the `api_keys.account_balance_usdt` writer. Re-measured on PROD 2026-12-20 through the MCP (marker PRODUCTION): FIND-01 and FIND-02 reproduce unchanged (every MT5 USD key-list value differs from its `key_inputs` anchor; the two BTC keys agree). Changing the writer moves every MT5 USD key-list figure, so BAUM-04 is UI PR work and held.
- Parallel phase 300 edits `analytics-service/services/job_worker.py` (hunks near `run_derive_broker_dailies_job` and `_ccxt_full_history_verdict`, plus `tests/test_bybit_first_mark_freeze.py`); 301 has no code yet but owns the Bybit mark and anchor code. Keep 289's `job_worker` edit to the anchor epilogue and `_key_inputs_payload`, and re-check the merge against origin/main before the push.

</code_context>

<specifics>
## Specific Ideas

- Copy is the 288 spec's, verbatim: `Counted in AUM as account equity: balance plus open profit and loss.`; `Counted in AUM as wallet balance only: open profit and loss could not be read on {day}.`; `Counted as wallet balance only: open profit and loss could not be read on {day}.`; `The breakdown by strategy appears after the next daily recompute.`
- The research reading of MT5 keys whose key-list balance disagrees with the book (FIND-01, FIND-02) is re-measured on PROD before the BAUM-04 plan is written (ROADMAP 289 SC-4), through the Supabase MCP with the marker query first.

</specifics>

<deferred>
## Deferred Ideas

- **FIND-14, the OKX funding account and the Bybit FUND wallet read into stored data**, routed to 289 as a 287 deferred item (287-FINDINGS § Deferred items routed). It is not in the ROADMAP 289 goal or its success criteria, and the coordinator's backend scope does not list it. Whether a funding-wallet balance counts as AUM capital is a founder ruling P-3 does not make for OKX and Bybit. Left out of both PRs and reported back to the coordinator.
- Using MT5 credit in AUM: an MT5-moving change, after 155.2 and only on a founder ruling (F-9).
- The Bybit anchor's wallet-only live arm, and the `uta_wallet_mismatch` refusal: Phase 301.

</deferred>

## Founder rulings 2026-12-21 (plans 289-12 and 289-13 checkpoints)

Founder answer, verbatim: "Yes, all as drafted (Recommended)" (AskUserQuestion, relayed by the coordinator). The copy below is used verbatim.

- Plan 12: d1-shorten, aum allocation context: "The capital in your allocation's accounts: each counts its balance plus open profit and loss once. A derivative's notional is exposure, not capital, and never counts." d2-dash. d3-positions.
- Plan 13: q1-copy — no_returns: "{label}: {disconnected|deleted} {day}. Its history is not included, because it has no daily returns to add." + A-CHECK-IT; same_account_as_connected_key_pending: "{label}: {disconnected|deleted} {day}. Its history is not included yet, while we check whether it read the same exchange account as a key you still have connected." + A-CHECK-IT. q2-backend (follow-up backend plan writes the day on a nonpositive omission; 288's no-capital line then used verbatim). q3-interim. q4-dash. q5-join. q6-copy, sr-only: "No return to show for this year yet." q7-asof. q8-288. q9-s2line.
- Plan 13 Task 4 (routed from UI review round 3) needs no ruling.
- **q8, re-ruled 2026-12-21 (AskUserQuestion, relayed by the coordinator).** Founder answer, verbatim: "No line when null (Recommended)". A T1 BTC key row whose AUM basis was never recorded (basis null) prints no basis line. This supersedes the q8-288 pick above, which rested on a misdescription of the interim: the question called the muted account-equity line the current behaviour, but since the 2026-12-20 SF-02 amendment ("null means not recorded") the built code prints no basis line for a null basis, and PR #1564 keeps it that way. No code change follows from this ruling.
