# Phase 300: OUTOFWINDOW - Research

**Researched:** 2026-12-20
**Domain:** Bybit (ccxt) key-mode derive: anchor scope, backward NAV roll, first-return-day, allocator `out_of_window_flow` verdict
**Confidence:** HIGH on the cause (reproduced offline on PROD-read inputs with the production functions); MEDIUM on the exact venue event of 2026-11-30/12-01 (inferred, see A1); HIGH on the fix location

<user_constraints>
## User Constraints (from CONTEXT.md)

### Locked Decisions
(Copied from `300-CONTEXT.md` `## Implementation Decisions`; the "Measured at discuss time" block is evidence, not a decision, and is re-checked below.)

- **Where the fix lives.** The fix goes where the research shows the cause: in the Bybit (ccxt) writer path (`job_worker` `derive_broker_dailies` ccxt branch -> `broker_dailies.combine_realized_and_funding` -> `transforms.trades_to_daily_returns_with_status` -> `nav_twr`), or in the flow read, or in the anchor. The 254 rule and the D-13 opening run in `replay_key_equity` are founder-ruled; changing what they count as out of window is NOT decided here. If the research concludes the rule itself must change, the phase stops and reports that to the orchestrator as a founder question with a recommendation (`test_non_adjacent_pre_window_flow_keeps_out_of_window_flow` pins the current rule). Reversibility: costly.
- If the root cause is the stale Bybit anchor from `uta_wallet_mismatch` (Phase 301's cause), this phase does not fix it a second time. It records the dependency, and the orchestrator decides the order of 300 and 301.
- If the 2026-01-22 flow really predates any history the venue lets us measure, the reason stays and the Overview copy names what the founder can do (ROADMAP criterion 2). The copy is user-facing text and follows DESIGN.md.
- **155.2 freeze (P-12, widened).** A Bybit-only cause and a Bybit-only fix move no MT5 figure, so the freeze does not hold the merge. If the fix touches shared code (`nav_twr`, `transforms`, `replay_key_equity`, the compose), the plan must show every MT5 key's stored series and its composed contribution byte-identical before and after, on PROD-read inputs, or the branch ships held.
- **Evidence (criteria 2 to 4).** "After the next compose" cannot be shown before merge, and PROD writes are reported, not made. Pre-merge evidence is a local before/after replay on PROD-read inputs for all six books' `equity_curve` verdicts (criterion 3) and for id-17 (criterion 2). The post-merge reading on PROD after the next nightly derive and compose is a human_needed item.
- If the Bybit key's stored returns change, the strategy linked to it changes too (same series). The plan names that change and states it is the cause being fixed, not collateral.
- The gate must not pass by accident: Bybit's ~365-day flow retention would stop fetching the 2026-01-22 deposit from about 2027-01-22, which would make the reason vanish with no fix. The gate reads the fixed code path, not the passage of time.
- PROOF-01 (V-2): every gate goes RED on pre-fix code or a neutered copy, with its named arm first, is restored from a byte backup (`cp` back, `cmp`) and goes GREEN; the neuter, the command, the RED line and the GREEN line are recorded verbatim in the plan SUMMARY.
- Decided autonomously (reversible technical): culprit key found from `key_inputs` + `csv_daily_returns` day range; segmented replay hides no second flow (re-measure at plan time); pre-merge evidence is a local replay; the 365-day retention edge is kept out of the gate by a fixture that keeps the flow; the book and key are named by the 287 pseudonyms (id-17, id-17-BYBIT-1) and amount classes; the strategy linked to id-17-BYBIT-1 is in scope as the same cause.

### Claude's Discretion
- The test fixture shape and file for the gate, and whether the replay script is committed as a test or kept in the scratchpad (PROD-read values never go into tracked fixtures).

### Deferred Ideas (OUT OF SCOPE)
- The extreme daily returns on id-17-BYBIT-1 (about -99 % and -83 % days) may share the cause found here. If they do not, they are recorded in the phase's findings for the orchestrator to book, not fixed here. (Answered below: they DO share the cause.)
- Out of scope per the phase boundary: the Bybit `uta_wallet_mismatch` mark refusal and the `stale_mark_carry` it causes (Phase 301 UTAMARK), and `window_truncated` (not a `_BLOCKING_REASONS` member).
</user_constraints>

<phase_requirements>
## Phase Requirements

No requirement IDs are booked for this phase (ROADMAP "Requirements: none yet; booked from 287 FINDINGS"). PROOF-01 (V-2) applies as a success criterion.

| ID | Description | Research Support |
|----|-------------|------------------|
| PROOF-01 | Every gate the phase relies on goes RED on pre-fix code or a neutered copy, named arm first, byte-restore, GREEN | `## Validation Architecture` names each gate, its neuter edit and the arm that must go RED |
</phase_requirements>

## Project Constraints (from CLAUDE.md)

- Public repo with `.planning/` tracked: no UUIDs (or UUID fragments), account labels, account numbers, project refs or home paths in tracked text. Use the 287 pseudonyms `id-17` and `id-17-BYBIT-1` and amount classes. This file follows that rule: every PROD amount below is a class or a percentage, never a figure.
- Tests: pytest runs only from `analytics-service/` (`cd analytics-service && pytest ...`); never `importlib.reload` in tests; `grep -a`. CI also runs `mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ ...` from `analytics-service/` (`.github/workflows/ci.yml`, step "Type gate - mypy strict over the running-service surface"), so every brief that touches analytics carries mypy.
- Gates must be able to fail (PROOF-01): neuter, see RED, restore from a byte backup (`cp` back, `cmp`), see GREEN. Never `git checkout/restore/stash` on uncommitted work.
- CHANGELOG discipline: every ship writes an entry (cross-check commits against bullets) in the same commit as the VERSION bump. TODOS.md holds open work only; a ship deletes the entries it closes and names them in the CHANGELOG. LOW and Info review survivors are not booked in TODOS.md.
- Before `CREATE OR REPLACE` re-base on the latest definition (not applicable: this phase needs no migration).
- Cite by symbol, not by bare line number (line numbers drift). Line ranges below are bound to commit `6da6a2eb4` (the worktree HEAD) and are given so a claim can be re-read, not as anchors to copy into prose.
- Annualization, MT5 freeze, no AI attribution trailers, no `[skip ci]`-style tokens in commit messages (CLAUDE.md "CI gate integrity").
- Design System: DESIGN.md governs any user-facing copy. The copy branch (fork 4) is NOT triggered by this research, so no copy changes are proposed.

## Summary

**The one out-of-window flow is a symptom, and the rule is behaving as designed.** id-17-BYBIT-1's stored return series starts on 2026-01-26 because the four days 2026-01-22, 23, 24 and 25 are all `negative_nav_guard` days in the writer: the reconstructed NAV they start from is below zero, so `nav_twr.chain_linked_twr` leaves them NaN and `run_derive_broker_dailies_job` writes no row for a NaN day. The first day whose starting NAV is positive is 2026-01-26. `replay_key_equity` then sees a deposit dated 2026-01-22, four days before the first return day, and counts it (the 254 rule exempts only the day before the first return day, the 2026-01-25 deposit). [VERIFIED: offline replay, below]

**Why the reconstructed NAV is negative.** `run_derive_broker_dailies_job` anchors the backward roll on the live "stable-coin wallet" (`exchange.fetch_account_equity_and_upnl_usd` -> `fetch_bybit_stable_wallet_with_status`, Phase 231 VREAD-01), which by that phase's recorded decision never counts a non-stable coin. The flow read (`bybit_unified_flows.fetch_bybit_unified_flows`) books EVERY Unified `TRANSFER_IN`/`TRANSFER_OUT` at its USD value, and the P&L stream (closed P&L for `linear` plus funding) records no spot movement. On 2026-11-30/12-01 the account's capital moved from USDT into a non-stable (BTC) holding (holdings rows: USDT falls by about $140k, BTC of a $100k-$1M class appears the same night, no flow in the stored list; marks refused from the 11-30 mark). From that night the stable-only anchor is smaller than the account by that amount, and every nightly derive rolls the whole realized era back from the smaller anchor, so the January levels are negative. Before 2026-12-01 the same code produced a coherent series. [VERIFIED for the mechanism's effect; the venue event itself is [ASSUMED], A1]

**The extreme daily returns share the cause.** On the same PROD-read inputs the production functions reproduce all 24 NaN days (2026-01-22..25, 04-10, 09-09, 09-13, 10-07..10-23), the three `tiny_base_days`, the guard flags, and the stored returns to within 3e-4 at the stored extremes (-98.6 % on 04-09, +38 % on 04-11); the Oct 26 -82.8 % is the first-mark seam computed from the same mis-leveled chain. With an all-asset anchor, 17 days beyond +/-25 % become 0 or 1. The three stored `dropped_day_pnl` amounts equal the per-day sums of the PROD ledger rows to the cent (a check that involves no fitted number). [VERIFIED]

**Primary recommendation (fork 1, a source fix; no rule change; no copy change; no MT5 code).** Two Bybit-gated plans plus an evidence plan:
1. **Anchor scope** (`services/exchange.py`, the Bybit arm of the anchor helpers): the derive anchor becomes the all-asset realized wallet (stable coins at 1.0, other coins priced by the existing shared rule `_price_wallet_totals` with its dust rule), so the anchor has the same scope as the flows and as the mark's wallet. This reverses a Phase 231 recorded decision (founder-visible, section "Fork answers"). It is also a hard prerequisite of Phase 301 (see below).
2. **Freeze the pre-mark series on the first stored mark's wallet** (`job_worker` derive, Bybit-gated): once a key has stored marks, the realized era is rolled from the first mark's own wallet, never from the live wallet. Anchor scope alone clears id-17 today but is price-fragile (a BTC fall of about 13 % brings `out_of_window_flow` back, measured); the freeze is time-invariant and is what `nav_marks_apply` rule 3 already promises ("the base ... cannot move between derives").
3. **Evidence plan**: local before/after replay on PROD-read inputs (id-17 moves, the other five books do not), PROOF-01 gates, human_needed post-merge reading.

## Architectural Responsibility Map

| Capability | Primary Tier | Secondary Tier | Rationale |
|------------|-------------|----------------|-----------|
| Reading the venue wallet (anchor) | Analytics service (ccxt read, `services/exchange.py`) | - | Only the service holds the exchange object; the anchor scope is decided where the wallet is read |
| Pricing non-stable wallet coins | Analytics service (`services/equity_reconstruction._price_wallet_totals`) | - | One shared rule already prices the mark's wallet; reuse, never a second pricer |
| Backward NAV roll and TWR | Analytics service (`services/nav_twr.py`, `transforms.py`, `broker_dailies.py`) | - | Pure functions; unchanged by this phase |
| Realized-era freeze at the first mark | Analytics service (`job_worker` derive tail + `nav_marks_apply`) | Database (`api_key_nav_marks`, write-once) | The stored mark is the immutable input; the derive reads it |
| Verdict (`out_of_window_flow`, `is_trustworthy`) | Analytics service (`allocator_equity_derive.replay_key_equity`, compose) | Database (`allocator_equity_derived`) | Pure positional rule over stored day sets; founder-ruled, unchanged |
| "rebuilding" Overview state | Frontend (`src/lib/degrade-warnings.ts`, `EquityHistoryRebuilding.tsx`) | - | Reads the stored verdict; no change needed once the verdict is clean |

## Standard Stack

### Core
No new library. Everything is existing in-repo code.

| Component | Where | Purpose | Why standard here |
|-----------|-------|---------|-------------------|
| `fetch_bybit_stable_wallet_with_status` | `analytics-service/services/exchange.py` | Today's Bybit derive anchor (stable coins only) | The seam to widen |
| `_price_wallet_totals`, `_drop_bybit_dust_unpriced` | `analytics-service/services/equity_reconstruction.py` | Prices every held asset in USD with one rule; names unpriced coins; drops dust-sized gaps | Already used by the forced rebuild anchor and the Bybit UTA mark; "one rule" is a recorded invariant (`test_shared_stable_set_drives_the_anchor_and_the_mark`) |
| `combine_realized_and_funding` -> `trades_to_daily_returns_with_status` -> `reconstruct_nav_and_twr` / `chain_linked_twr` | `services/broker_dailies.py`, `transforms.py`, `nav_twr.py` | The writer; not modified | Pins and byte-identity tests exist |
| `apply_marks`, `read_key_marks`, `StoredMark` | `services/nav_marks_apply.py`, `services/nav_marks.py` | The marks seam the freeze uses | Rule 3 is the contract |

### Alternatives Considered
| Instead of | Could Use | Tradeoff |
|------------|-----------|----------|
| Anchor scope + first-mark freeze | Anchor scope alone | Passes today, flips back on a ~13 % BTC fall (measured), and rewrites past returns nightly with the BTC price. Rejected as the whole fix |
| Anchor scope + first-mark freeze | First-mark freeze alone | Clears and holds id-17, but a new Bybit key holding BTC would never get a first mark (D-04 `wallet_basis_mismatch`), so the same untrustworthy book recurs; and Phase 301 cannot mark the key. Rejected as the whole fix |
| Source fix | Widen the 254 exemption / change the positional rule | Founder-ruled, costly to reverse, and unnecessary: the rule is correct for the series it is given |
| Source fix | Keep the reason and change Overview copy | Only valid if the flow predates measurable history. It does not: the account's first P&L row, first funding row and first deposit are all 2026-01-22 |
| Booking `CURRENCY_BUY/SELL` rows as stable-scope flows | Keep the stable-only anchor and subtract the conversion | Would make the book lose the converted capital on the conversion day while holdings still show it; contradicts P-3 (capital counted once, in the book). Rejected |

**Installation:** none. **Version verification:** not applicable (no package is added, changed or removed).

## Package Legitimacy Audit

No external package is installed or recommended by this phase. Packages removed due to SLOP: none. Packages flagged SUS: none. (The planner adds nothing to `requirements*.txt`.)

## Architecture Patterns

### System Architecture Diagram (the ccxt key-mode path for a Bybit key, with the break marked)

```
nightly derive_broker_dailies (key mode, venue=bybit)
  |
  |-- anchor read ----------------------------> equity  = STABLE-coin wallet only          [BREAK 1]
  |     exchange.fetch_account_equity_and_upnl_usd -> fetch_bybit_stable_wallet_with_status
  |     (Phase 231 VREAD-01: "a non-stable coin ... is never parsed and never added")
  |
  |-- mark read (once per UTC day) -----------> (nav, open_pnl, wallet) | refusal token
  |     equity_reconstruction.read_marked_equity_usd -> _read_bybit_uta_mark
  |     refusal order: ... uta_wallet_mismatch (Bybit totalWalletBalance vs OUR priced wallet) ...
  |     then nav_marks.build_mark_read: wallet_basis_mismatch (mark wallet vs the derive's STABLE anchor)
  |
  |-- realized P&L : exchange.fetch_daily_pnl  (GET /v5/position/closed-pnl, category=linear only)
  |-- funding      : funding_fetch.fetch_funding_bybit
  |-- flows        : bybit_unified_flows.fetch_bybit_unified_flows
  |                  (GET /v5/account/transaction-log, accountType=UNIFIED, TRANSFER_IN / TRANSFER_OUT, ANY coin, valued in USD)
  v
combine_realized_and_funding(realized, funding, account_balance=equity, external_flows=flows)
  -> trades_to_daily_returns_with_status -> reconstruct_nav_and_twr
       _union_flow_days (flow days join the index)  -> reconstruct_nav: NAV[t-1] = NAV[t] - pnl[t] - F[t], from equity
       chain_linked_twr: prev <= 0 -> negative_nav_guard -> returns[t] = NaN          [BREAK 2: the symptom]
  -> gap_fill_daily_returns (fills ONLY labels absent from the index with 0.0; NaN stays NaN)
  -> _leave_out_tiny_base_days
  v
flow-coverage terminus (no-op here) -> apply_marks (days before the first mark keep the chain's values;
  first mark's base L(S-1) = (w_S - F_S)/(1 + r_S) uses r_S from THE SAME chain)      [BREAK 3: seam]
  v
csv_daily_returns upsert: NaN days are skipped (no row); span reconcile deletes absent days in the span
key_inputs:<key> upsert (flows, anchor_usd, realized_terminal_*, dropped_day_pnl, tiny_base_days, marks_since)
  v
compose (derive_allocator_equity) -> replay_key_equity: flow day < first stored return day, not the day before it
  -> out_of_window_flows += 1 -> OUT_OF_WINDOW_FLOW (blocking) -> is_trustworthy False -> Overview "rebuilding"
```

### The central answer, step by step (re-measured on PROD 2026-12-20; CLI, read-only, marker query first)

**Facts read from PROD** (classes and percentages only):
- `key_inputs` row of id-17-BYBIT-1: flows on 2026-01-22 (deposit, $10k-$100k class), 2026-01-25 (deposit, $100k-$1M class), 2026-01-28 (deposit, $10k-$100k class), 2026-08-20 and 2026-09-08 (withdrawals, $10k-$100k class each); `marks_since` 2026-10-26; `marks_trailing_since` 2026-11-30; `nav_mark_refusal` `uta_wallet_mismatch`; `realized_terminal_day` 2026-11-29; `tiny_base_days` and the three `dropped_day_pnl` days 2026-09-09, 2026-09-13, 2026-10-07. [VERIFIED: PROD read]
- `csv_daily_returns` for the key: 288 rows, 2026-01-26..2026-11-29. First rows +24.6 %, -37.8 %, -32.9 %, -16.3 %; 18 days beyond +/-25 %, among them -98.6 % (04-09), +38 % (04-11), -71 % (10-06) and -82.8 % (10-26). [VERIFIED: PROD read]
- The linked strategy's ledger (`trades`, `order_type = 'daily_pnl'`, 333 rows from 2026-01-22) and `funding_fees` (rows from 2026-01-22 11:00Z): the account traded, paid and received funding on 2026-01-22. First P&L day, first funding day and first deposit day are the same day. [VERIFIED: PROD read]
- `strategy_analytics.data_quality_flags` of the linked strategy: `negative_nav_guard`, `dust_nav_guard`, `pnl_dominated_guard`, `tiny_base_guard`, `flow_timing_day_level_large`, `twr_chain_broken`. [VERIFIED: PROD read]
- `allocator_holdings` (spot, this key): USDT only through 2026-11-30 (the $100k–$1M class), then on 2026-12-01 a BTC row appears ($100k-$1M class) and USDT falls to about $22k; the USDT-plus-BTC total on 12-01 is within about 1 % of the 11-29 mark's equity. No flow row exists for it in the stored list (but see A1: the stored list omits any flow after the last mark day by design, `held_out_flow_days`). [VERIFIED: PROD read]
- `api_key_nav_marks`: 35 rows, 2026-10-26..2026-11-29 (wallet = `nav_usd - open_pnl_usd`, $100k-$1M class on the first mark). [VERIFIED: PROD read]
- A census of live Bybit keys by latest spot holdings: one live key holds a non-stable spot row (this one); four disconnected keys hold stable rows only. [VERIFIED: PROD read]

**Hypotheses, each cited and tested:**

| # | Hypothesis | Verdict | Evidence |
|---|-----------|---------|----------|
| (a) | The backward roll from the anchor makes the January levels non-positive, so those days are NaN | **CONFIRMED** | `chain_linked_twr` `guard_key = _guard_denominator(prev, floors.dust_nav)` -> `flags[guard_key] = True; continue`; `_guard_denominator` returns `"negative_nav_guard"` for `prev_nav <= 0`. The writer loop is index-day by index-day; 01-22..01-25 each have a P&L row (so they are index days, not quiet days) and 01-22/01-25 also carry a flow. Replay below shows prev <= 0 on exactly those four days |
| (b) | A leading-trim or first-valid-day rule in the writer | **KILLED** | No such rule exists. `gap_fill_daily_returns` reindexes `[min, max]` with `fill_value=0.0` and keeps NaN as NaN; the csv write is `for ts, val in returns.items() if pd.notna(val)` (job_worker, `rows_payload`); the span reconcile deletes only days absent from the payload inside `[span_start, span_end]`. The days are absent because they are NaN, not because they are trimmed |
| (c) | The flow read mis-dates or mis-classifies a flow (for example an internal Funding->Unified transfer counted as a deposit) | **KILLED as the cause** | The flows are read from `transaction-log` `accountType=UNIFIED`, types `TRANSFER_IN`/`TRANSFER_OUT` (`UNIFIED_FLOW_TYPES = ("TRANSFER_IN", "TRANSFER_OUT")`). Replay with exactly those flows on the exact ledger reproduces the stored series to 3e-4, and the two implied flows inside the realized era (+$10k-$100k on 01-28, -$10k-$100k on 08-20) come out of the stored returns as the stored flows to the dollar (`F_t = NAV_t - NAV_{t-1} - P_t` with `NAV_{t-1} = P_t / r_t`). A mis-dated opening deposit would not reproduce this. Residual caveat: Bybit documents no `type` list on the transaction-log page itself (it links an enum), see Open Question 3 |
| (d) | The ~365-day Bybit retention terminus | **KILLED** | `BYBIT_DEPOSIT_TERMINUS_DAYS: int = 365`; the derive ran on 2026-12-20, so the floor is 2025-12-20, before every flow and before the first P&L day. `apply_flow_coverage_terminus` is a no-op here (`flow_coverage_terminus_day` returns None when `first_return_day >= terminus`). The flow would only leave the fetch window from about 2027-01-22 (CONTEXT) |

**The arithmetic (PROD-read ledger, production functions):**
1. Replaying `combine_realized_and_funding(realized, funding, account_balance=A, external_flows=flows, full_history=True)` with A in the USDT-only wallet class (fitted in the $10k–$100k class on the final derive; the value is degenerate with the last P&L day, so it is reported as a class, A1) reproduces, against the stored rows: the identical 24 NaN days, the identical `tiny_base_days` and flag set, and daily returns within 3e-4 (maximum) / 7e-6 (median) for every day before the first mark. Examples: 01-26 +24.59 % (stored +24.61 %), 01-27 -37.77 % (-37.80 %), 04-09 -98.62 % (-98.64 %), 10-06 -71.07 % (-71.19 %). [VERIFIED: offline replay]
2. In that replay the reconstructed pre-history capital is negative, in the $100k-$1M magnitude class, because the roll subtracts $100k-$1M of deposits (net of withdrawals) from a wallet in the $10k-$100k class. NAV at the end of 01-22, 01-23 and 01-24 is still negative, and at the end of 01-25 it is positive but in the $1k-$10k class (after the $100k-$1M deposit). So `prev` is negative on 01-22 (day 0), 01-23, 01-24 and 01-25, and first positive on 01-26. That is exactly "first stored return 2026-01-26, +24.6 %": a +$2k-class day on a +$9k-class base.
3. `replay_key_equity` (production function) on the stored day set, the stored flows, anchor, realized terminal and tiny days returns `out_of_window_flow` with flags `out_of_window_flows: 1` and `opening_deposit_exempted: 1`. [VERIFIED: offline replay; also the CONTEXT's own reproduction]

**What changed on 2026-11-30/12-01 (the trigger):**
- With the anchor replaced by the USDT wallet of 2026-11-30 (the $100k–$1M class, before the move) the same replay gives: first valid return day 2026-01-23 (day 0 is `negative_nav_guard` by a few hundred dollars), one NaN day, maximum |r| about 20 %, and the 01-22 deposit is the opening eve, exempted by the 254 rule. So before 2026-12-01 the series was coherent and the key replayed clean. [VERIFIED: offline replay; that the verdict itself was trustworthy before 12-01 is [ASSUMED], A2, because the history of the stored verdict is not kept]
- From 2026-12-01 the live stable wallet is smaller by the converted amount, and because the derive re-derives every pre-mark day nightly from the live wallet, all pre-mark rows (and the first mark's seam row) were rewritten on the smaller base. The `csv_daily_returns` table has no `updated_at` trigger (only `csv_daily_returns_owner_coherence` exists), which is why `updated_at` still reads 2026-10-10 on rewritten rows.
- The same trigger explains Phase 301's start date: the mark refusals begin with the 2026-11-30 mark, the night the holdings change.

**Why this is not a separate "stale anchor" problem.** The compose verdict reads only the stored day set, the stored flows and the stored returns; the stale `anchor_usd` (the 11-29 mark carried forward) does not enter the `out_of_window_flows` count. So Phase 301's stale anchor is not the root of this verdict; the shared trigger is the wallet composition change.

### Recommended Project Structure (touch list for the planner)
```
analytics-service/
  services/exchange.py                 # Bybit anchor helpers: price non-stable coins (plan 01)
  services/equity_reconstruction.py    # reuse _price_wallet_totals + _drop_bybit_dust_unpriced (imported lazily, see Pitfall 1)
  services/job_worker.py               # plan 02: Bybit-gated first-mark anchor for the realized combine
  tests/test_upnl_venues.py            # flip the non-stable pin (plan 01)
  tests/test_exchange.py               # _BYBIT_STABLE_ARMS non-stable arms (plan 01)
  tests/test_nav_marks_l4_read.py      # split the BTC "mixed-basis" case by venue (plan 01)
  tests/test_allocator_equity_inception.py   # NOT edited; must stay GREEN (rule untouched)
  tests/<new>                          # the two PROOF-01 gates below
```

### Pattern 1: all-asset realized wallet for the Bybit anchor (plan 01)
**What:** `fetch_bybit_stable_wallet_with_status` keeps its three-state contract `(balance, balance_error)` and its signed `math.fsum` over stable coins; it additionally prices every positive non-stable coin through the shared rule and adds it. A coin that cannot be priced and is not dust-sized by Bybit's own `usdValue` makes the read `(None, True)` (an undercount is never returned), exactly as a malformed stable quantity does today. A negative non-stable quantity (a borrow) is `(None, True)` as well, because `_price_wallet_totals` skips `q <= 0` and would silently overstate; the mark path already refuses a borrow by name (`borrow_present`). `RateLimitExceeded` from a ticker read must propagate (the shared rule re-raises it).
**Why this scope:** it is the scope of the flows (every currency crossing the Unified edge, valued in USD) and of the mark's wallet (`totalWalletBalance` is "Account wallet balance (USD): sum of Asset Wallet Balance by USD value of each asset").
**Skeleton (shape only, values from verified symbols):**
```python
# Source: analytics-service/services/exchange.py::fetch_bybit_stable_wallet_with_status (today),
#         services/equity_reconstruction.py::_price_wallet_totals, ::_drop_bybit_dust_unpriced
async def fetch_bybit_wallet_with_status(exchange):   # new name or widened helper: planner decides
    balance = await exchange.fetch_balance()           # unchanged error handling and scrubbed class-only logs
    totals = balance["total"]
    stable = math.fsum(float(q) for c, q in totals.items() if is_stable_value(str(c)) and q is not None)
    # Function-local import: services.equity_reconstruction imports services.exchange (aclose_exchange)
    from services.equity_reconstruction import _drop_bybit_dust_unpriced, _price_wallet_totals
    non_stable = {c: q for c, q in totals.items() if not is_stable_value(str(c))}
    priced, partial = await _price_wallet_totals(exchange, non_stable)
    _drop_bybit_dust_unpriced(partial, balance)
    if partial:               # an unpriced, non-dust coin: never a smaller anchor
        return None, True
    total = stable + priced
    return (total, False) if total > 0 else (None, False)
```
The sign, `None`-quantity and malformed-quantity arms of the existing helper (`_BYBIT_STABLE_ARMS`) are kept verbatim for stable coins; the planner adds the new non-stable arms listed under Validation.

### Pattern 2: anchor the realized era on the first stored mark's wallet (plan 02)
**What:** In the Bybit key-mode and strategy-mode derive, when the key has stored marks, the realized combine runs on records, funding and flows dated on or before the first mark day `S`, with `account_balance = nav_usd - open_pnl_usd` of that first mark (its all-asset realized wallet) instead of the live wallet. Days after `S` are not read from the realized chain anyway (`apply_marks` rule 6: "every realized input day on or after S is absent").
**Why it is the sturdier root fix:** `nav_marks_apply` rule 3 states the wallet-base formula `L(S-1) = (w_S - F_S) / (1 + r_S)` and the claim that "the base ... is final the day S is stored and cannot move between derives (review CR-01)". That is only true if `r_S`, the realized return on day S, comes from a chain that ends on `w_S`. Today `r_S` comes from the live-anchored chain, so the claim is false whenever the live wallet changes composition: the stored 10-26 row is -82.8 % against -2.7 % on the frozen chain (measured). With the chain ended on `w_S`, `chain NAV(S) = w_S`, `r_S = P_S / L(S-1)`, and rule 3 returns `L(S-1)` exactly.
**Measured (PROD-read ledger, production functions):** first valid return day 2026-01-23 with day 0 a negative-base NaN, one NaN day in the pre-mark era, maximum |r| about 19 % (no 17 extreme days), seam return -2.7 %, and `replay_key_equity` on the resulting day set returns NO degrade reason (flags `{opening_deposit_exempted: 1}`). The first valid day stays 2026-01-23 for any first-mark wallet from 0.7x to 1.0x of its stored value, and 2026-01-22 above 1.1x; and the stored mark never changes, so the margin is time-invariant.
**Scope guards the planner must keep:** (1) gate on `venue == "bybit"`; OKX, Binance and sFOX share "THE MARK'S WALLET" branch of `apply_marks` and must be shown call-identical (spy test), because P-13 keeps OKX in this milestone and any change to its series needs its own measurement. (2) Flow placement near `S`: rule 10/D-23 moves a flow dated `S+1` made before the mark's read into day `S`. The id-17 data has no flow within 6 weeks of `S` (last flow 2026-09-08), so this path is NOT exercised by PROD data; the planner needs a synthetic arm with a flow on `S` and on `S+1` (use `placed_flow_instants`, never a re-implementation). (3) `read_key_marks` is called after the combine today; the stored marks must be read first (one more read, no venue call). (4) A key with no stored mark keeps the live anchor (plan 01 makes that anchor all-asset).

### Anti-Patterns to Avoid
- **Fixing the verdict by moving the exemption** (`opening_eve`, `FULL_HISTORY_VENUES`, `_opening_flow_run`): a downgrade, founder-ruled, and the series underneath stays wrong.
- **Anchor scope alone as the whole fix**: passes by accident today (margin below).
- **Dropping the 2026-01-22 flow** from the Bybit flow list: the flow is real (it opens the account).
- **Calling `_price_wallet_totals` on the whole `balance["total"]` without handling negatives/dust** (Pitfalls 2-3).
- **A second stable-coin definition** (the shared set `price_rule.is_stable_value` is one rule by pin).

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| Pricing non-stable wallet coins | A new ticker call and cache in `exchange.py` | `equity_reconstruction._price_wallet_totals` + `_drop_bybit_dust_unpriced` | One rule for anchor and mark; handles 429 re-raise, unusable `last`, dust |
| Which coins are stable | A coin list | `price_rule.is_stable_value` | Shared constant pinned by `test_shared_stable_set_drives_the_anchor_and_the_mark` |
| The first mark's base and flow placement | A copy of rule 3/10 in the derive | `apply_marks` / `placed_flow_instants` | The apply is the one place that says how |
| Out-of-window counting | A second positional rule | `replay_key_equity` as is | Founder-ruled (254, D-13) |
| Per-day guards | A clamp or substitute for a negative base | `chain_linked_twr` guards | "NEVER substitute" is a pinned source-scan rule |

**Key insight:** every mechanism needed already exists and is pinned; the defect is that two of them (anchor, flows) are scoped differently and a third (pre-mark freeze) is not implemented as its own docs describe.

## Runtime State Inventory

(Not a rename phase, but the fix rewrites derived state, so the five categories are answered.)

| Category | Items Found | Action Required |
|----------|-------------|------------------|
| Stored data | `csv_daily_returns` rows of id-17-BYBIT-1 and of its linked strategy (same series): every pre-mark row and the first-mark seam row (2026-10-26) change on the next derive after merge; the marks-era rows after 10-26 do not (they are mark-to-mark). `key_inputs:<key>`: `dropped_day_pnl`/`tiny_base_days` shrink (the guard days vanish). `allocator_equity_derived` `equity_curve` of id-17 recomposes. `api_key_nav_marks`: untouched (P-7: marks are write-once) | Code edit only; no data migration. Name the rewrite in CHANGELOG and SUMMARY as the cause being fixed (CONTEXT) |
| Live service config | None. No dashboard, cron or workflow carries a Bybit anchor literal | None, verified by grep of `.github/workflows` and `supabase/migrations` for the helper names |
| OS-registered state | None | None |
| Secrets / env vars | None; the Bybit key is read through the existing path | None |
| Build artifacts | None | None |

**Nothing found in categories 2-5:** verified by `grep -rn "fetch_bybit_stable_wallet_with_status\|fetch_account_equity" analytics-service/services analytics-service/routers`: the Bybit anchor is read at two sites only, the key/strategy derive and the composite member reconstruct (`job_worker`), plus the 2-tuple `fetch_account_equity_usd` that shares the helper.

## Common Pitfalls

### Pitfall 1: import cycle
**What goes wrong:** `services/equity_reconstruction.py` imports `services.exchange` (`aclose_exchange`), so `exchange.py` cannot import it at module top. **How to avoid:** a function-local import inside the helper (the same pattern `nav_marks.build_mark_read` already uses for the tolerances). **Warning sign:** `ImportError` at collection of any test.

### Pitfall 2: a worthless coin with no ticker blocks the anchor every night
**What goes wrong:** an airdropped dust coin has no `/USDT` ticker; `_price_wallet_totals` records it unpriced; without `_drop_bybit_dust_unpriced` the anchor is `(None, True)` forever and the derive falls to the heuristic-capital path. **How to avoid:** call `_drop_bybit_dust_unpriced(partial, balance)` as the mark path does. Pin both arms (dust dropped, non-dust unpriced refused).

### Pitfall 3: a borrowed non-stable coin
`_price_wallet_totals` skips `q <= 0`; the stable helper subtracts a negative stable (MD-01). A negative non-stable must NOT be silently skipped (anchor overstated): return `(None, True)`.

### Pitfall 4: the anchor widening flips the mark's D-04 check, on Bybit only
`nav_marks.build_mark_read` refuses `wallet_basis_mismatch` when the mark's wallet differs from the derive's own wallet by more than `max(1 USD, 0.5 %)`. Today the pin `test_the_dry_run_sequence_reaches_the_verdict_the_derive_stores` (parametrized over `bybit` and `binance`, case `mixed-basis` with `{"USDT": 1000.0, "BTC": 0.1}`) expects `wallet_basis_mismatch`. After plan 01 the Bybit leg is markable (flip it), the Binance leg stays refused (Binance is unchanged, P-13). Split the parametrization; do not delete the Binance arm.

### Pitfall 5: the verdict is price-fragile under anchor scope alone
Measured on the PROD-read ledger: with an all-asset live anchor, the first valid return day is 2026-01-23 when the anchor is at or above about 0.88x of the 2026-12-20 estimate (both in the $100k–$1M class), and 2026-01-25/26 below it, which re-raises `out_of_window_flow`. A BTC fall of about 13 % crosses that line. It also rewrites every past return nightly with the BTC price (the unmodelled spot P&L is smeared into the early base). This is why plan 02 exists. A gate that only checks "no `out_of_window_flow` at one fixture price" passes by accident; the plan-02 gate must vary the non-stable price.

### Pitfall 6: gates that pass by date
The 01-22 flow leaves Bybit's fetch window about 2027-01-22 (`BYBIT_DEPOSIT_TERMINUS_DAYS = 365`; the transaction log itself serves "up to 2 years"). Every gate feeds the flows as fixtures; none may read the wall clock for the window.

### Pitfall 7: day-0 noise on a small positive base (recorded, not fixed here)
With an anchor that leaves the pre-history base a few hundred dollars POSITIVE (above the $100 dust floor, outside the $1 `residual_abs_tol` of the D-13 inception rule), day 0 is a measured day: 2026-01-22 reads about +460 % in the replay at a probe anchor in the $100k–$1M class. It is not triggered by id-17's real inputs (the base is negative under plan 02, so day 0 is a NaN day), but it is a latent inception-noise class for any ccxt key; report it to the orchestrator, do not fix it here.

### Pitfall 8: `is_trustworthy` is not the only reader
The linked strategy's `strategy_analytics` row, the key's holdings contribution and the Overview all read the rewritten rows. Criterion 3 is "no other BOOK changes verdict or curve except through the named cause"; the strategy's change is named in CONTEXT.

## Code Examples

### The writer guard that makes the four days NaN
```python
# Source: analytics-service/services/nav_twr.py::chain_linked_twr and ::_guard_denominator (HEAD 6da6a2eb4)
guard_key = _guard_denominator(prev, floors.dust_nav)
if guard_key is not None:
    flags[guard_key] = True
    continue  # break the chain-link for this day; NEVER substitute
# _guard_denominator:  if prev_nav <= 0: return "negative_nav_guard"
#                      if prev_nav < dust_floor: return "dust_nav_guard"
```
### The count that raises the reason
```python
# Source: analytics-service/services/allocator_equity_derive.py::replay_key_equity (HEAD 6da6a2eb4)
out_of_window_flows = sum(
    1 for fd in fbd if fd < lo or (fd > hi and fd not in stated)
) - len(opening_run)
...
if not history_reaches_inception:
    opening_eve = (date.fromisoformat(lo) - timedelta(days=1)).isoformat()
    if fbd.get(opening_eve, 0.0) > 0.0:
        opening_deposit_exempted = True
        out_of_window_flows -= 1
```
### The anchor that decides scope
```python
# Source: analytics-service/services/exchange.py::fetch_account_equity_and_upnl_usd
    if venue == "bybit":
        equity, balance_error = await fetch_bybit_stable_wallet_with_status(exchange)
        return equity, balance_error, 0.0, False
# fetch_bybit_stable_wallet_with_status docstring: "A non-stable coin (BTC, ETH, ...) is never parsed
# and never added: pricing it needs a ticker, and its absence from the anchor is the decided,
# reported scope of VREAD-01."
```
### The offline replay shape (kept in the scratchpad, never tracked)
Inputs read from PROD with the CLI (read-only, marker query first): the strategy's `daily_pnl` ledger rows and daily `funding_fees` sums, `key_inputs.flows`, the stored returns, the marks. Call `combine_realized_and_funding(realized, funding, account_balance=A, external_flows=flows, full_history=True)`, compare to the stored rows, then feed the day set to `replay_key_equity(returns, flows, anchor, history_reaches_inception=False, realized_terminal=(day, terminal), tiny_base_days=...)`. Scripts used here (untracked, orchestrator scratchpad, directory `p300`): `fit.py` (loader + `run`), `implied.py` (NAV from `P_t / r_t`), `scan7.py` (24 NaN days reproduced), `scan8.py`, `thresh.py` (margin), `postfix.py` and `candB.py` (post-fix replays).

## Fork answers (the CONTEXT's fork, in order)

1. **A writer / flow-read / anchor cause fixable at its source: YES.** Cause: anchor scope (stable-coin-only wallet) differs from flow scope (every Unified transfer, any coin) and from mark scope (all-asset wallet), and the pre-mark series is re-derived nightly from the live wallet instead of staying on the first mark's wallet. Minimal root-cause fix: plan 01 (Bybit anchor scope, `services/exchange.py`) + plan 02 (first-mark anchor, `job_worker` Bybit-gated). **MT5:** neither plan touches `nav_twr`, `transforms`, `replay_key_equity`, the compose or any MT5 branch; the only shared function touched is the derive tail, behind `venue == "bybit"`. Show byte-identity by (a) `git diff --stat` limited to `exchange.py` (Bybit arm), `job_worker.py` (Bybit-gated block) and tests, (b) a spy test proving the MT5, OKX and Binance calls to the combine and to `apply_marks` are argument-identical with and without stored marks, (c) the replay evidence plan: MT5 keys' stored series are inputs the change never reads. The 155.2 freeze does not hold the merge (P-12 widened: no MT5 figure moves).
2. **Phase 301's stale-anchor cause: NOT the root of 300, but 301 depends on 300.** The compose verdict reads only day sets, flows and returns, not `anchor_usd`. The shared trigger is the wallet composition change on 2026-11-30/12-01. DEPENDENCY: once 301 fixes `uta_wallet_mismatch`, the next refusal in the ladder is `build_mark_read`'s `wallet_basis_mismatch` (mark wallet in the $100k-$1M class against a stable-only anchor in the $10k-$100k class), so 301's success criterion 2 ("the next nightly mark is written") cannot hold unless plan 01's anchor widening is in. Recommended order: 300 plan 01 first (or 301 absorbs it, but then 300's verdict fix waits on 301). Both phases read `_price_wallet_totals`/`_read_bybit_uta_mark`; whichever lands second rebases the shared helper. The 300 anchor read must not depend on the mark succeeding (the 300 anchor is read before and independent of the mark read).
3. **The rule itself would have to change: NO.** Not a founder question. `replay_key_equity` is right to count a deposit four days before the first return day; the returns were wrong. The 254 and D-13 pins stay untouched and GREEN (`test_non_adjacent_pre_window_flow_keeps_out_of_window_flow`, `test_a_bybit_opening_deposit_the_day_before_the_first_return_is_not_out_of_window`, `test_job_exempts_a_bybit_opening_deposit_end_to_end`, `test_a_deposit_two_days_before_the_first_return_stays_out_of_window`). Note for the orchestrator: with the fix, id-17 passes through the 254 exemption (first return day 2026-01-23, 01-22 deposit is the opening eve), not through "no pre-window flow".
4. **The flow really predates measurable history: NO.** The account's first closed-P&L row, first funding row and first deposit are all 2026-01-22; Bybit serves the transaction log "up to 2 years" and the closed-P&L endpoint is titled "(2 years)". No copy change. For reference the Overview text is owned by `src/lib/degrade-warnings.ts` (`derivation_rejected`) and `src/app/(dashboard)/allocations/components/EquityHistoryRebuilding.tsx` (`REBUILD_REASON_CLASS`, class `held_back`); the verdict simply stops reading it once clean.

**Founder-visible reversal (Phase 231).** Plan 01 reverses a recorded decision of Phase 231 VREAD-01: "[Anchor] Non-stable collateral coins stay OUT of the anchor; a census row decided with a pinning test, flagged to the founder in the phase report" (231-CONTEXT, `Decided autonomously`; 231-06-SUMMARY: "Pricing non-stable coins into the anchor needs a ticker read and a decision on the realized basis; it is not done here"; 231-CONTEXT: "scope note, revisitable by a later phase"). It was an autonomous decision, not a founder ruling, so it is a normal phase decision, but it was flagged to the founder, so this phase's SUMMARY names the reversal and its measured consequence. Recommendation: reverse it, because this phase measured the consequence (one live Bybit key, one book untrustworthy since the first conversion) and the deferred "decision on the realized basis" is answered by the mark's own definition (wallet balance, no open profit).

**P-7 note.** P-7 reads "Stored write-once NAV marks are not rewritten. The book names the date from which each new rule applies." Marks are untouched by both plans. Derived rows (returns) are rewritten, as they already are nightly. Recommendation: the CHANGELOG entry and the SUMMARY name the merge date as the date from which the anchor rule applies; any in-product naming of rule dates belongs to the P-7 owner (289 BOOKAUM), not here. Ask the orchestrator if a stricter reading is intended (Open Question 5).

## State of the Art

| Old Approach | Current Approach | When Changed | Impact |
|--------------|------------------|--------------|--------|
| Bybit anchor = USDT only (`fetch_usdt_balance_with_status`) | every stable coin (VREAD-01) | v0.133.73.0 (2026-11-24) | Admits USDC accounts; leaves BTC out |
| Realized series only | marked-to-market NAV marks from the first mark (NAVMTM) | v0.133.1.0 (2026-10-27) | First-mark seam rule 3 introduced; pre-mark era still re-derived nightly |
| (this phase) | all-asset realized wallet anchor + first-mark anchored realized era | 300 | Closes the scope gap and the re-anchoring |

**Deprecated/outdated:** the Phase 231 line that BTC collateral "stays refused by name" for marks (pinned in `test_nav_marks_l4_read.py` for Bybit): flipped by plan 01.

## Assumptions Log

| # | Claim | Section | Risk if Wrong |
|---|-------|---------|---------------|
| A1 | The 2026-11-30/12-01 event was a USDT -> BTC conversion inside the Unified wallet (`CURRENCY_BUY`/`CURRENCY_SELL`, documented as "Currency convert"), not a BTC transfer-in plus a USDT transfer-out. The stored `key_inputs.flows` cannot show it: a flow dated after the last mark day (11-29) is held out by design (`held_out_flow_days`) | Summary, Architecture | Low for the fix: both shapes leave the stable-only anchor smaller than the flows and the account, and plan 01 fixes both. It changes only what the post-merge reading expects to see in the flow list. Settle with the Bybit transaction-log read for 2026-11-29..12-02 (Open Question 1) |
| A2 | id-17 read trustworthy before 2026-12-01 | Architecture | Low: it would only mean `out_of_window_flow` appeared earlier for another reason. The replay at the 11-30 anchor shows a clean replay (first valid day 01-23, exemption applies); the stored verdict history is not kept, so this is inferred |
| A3 | The final derive's stable anchor was in the $10k-$100k class (fitted, degenerate with the last P&L day); the holdings reading at 01:09Z of the same day shows a USDT figure in the same class | Architecture | None: only the class matters |
| A4 | Bybit's `unifiedMarginStatus`/UTA 2.0 account mode continues to hold for id-17-BYBIT-1 (the mark path refuses otherwise) | Pattern 1 | Low; not read this session |
| A5 | The closed-pnl endpoint covers 2 years (the docs sidebar title reads "Get Closed PnL (2 years)"; the page body does not state it) | Venue docs | Low: the fetch bound in code is 365 days (`fetch_daily_pnl`), independent of this claim |

## Open Questions

1. **What exactly moved on 2026-11-30/12-01?** What we know: holdings show USDT falling by an amount in the $100k–$1M class and a BTC row of the same class appearing in one night; the stored flow list cannot show it. Unclear: conversion versus transfer. Recommendation: do not block; the fix covers both. To settle (read-only, orchestrator, via the existing probe scripts, not PROD SQL): the Bybit `GET /v5/account/transaction-log` rows of type `CURRENCY_BUY`/`CURRENCY_SELL` and `TRANSFER_IN`/`TRANSFER_OUT` for 2026-11-29..2026-12-02 (the enum page lists `CURRENCY_BUY`/`CURRENCY_SELL` as "Currency convert, and the liquidation for borrowing asset(UTA loan)"). PROD cross-check SQL (read-only): `SELECT asof, symbol, quantity FROM allocator_holdings WHERE api_key_id = <key> AND holding_type = 'spot' AND asof BETWEEN '2026-11-29' AND '2026-12-03' ORDER BY asof, symbol`.
2. **Is B (first-mark freeze) in 300 or cut?** Recommendation: in 300 as its own plan. Cut it only if the flow-placement arm (flow on `S`, flow on `S+1`) cannot be made green without touching `apply_marks`; then ship plan 01 alone, record the measured fragility threshold (about 13 % BTC) in the SUMMARY, and book the freeze as a phase through `/gsd-phase`. Do not book it as a TODOS entry (CLAUDE.md rule (a)/(b) only covers closures and LOW findings; a real follow-up phase is the vehicle).
3. **Which transaction-log `type` values exist beyond `TRANSFER_IN/OUT`?** The official page does not list them (it links the enum); the enum fetch showed `CURRENCY_BUY`, `CURRENCY_SELL`, `CONVERT`, `SPOT_REPAYMENT_*`, `EARNING_REDEMPTION_*`. Not needed for the fix; relevant only if a later phase books conversions as events.
4. **Linked-strategy composite members.** `job_worker`'s composite member reconstruct (second call site of `fetch_account_equity_and_upnl_usd`) inherits plan 01. Recommendation: confirm at plan time whether any stitched strategy has a Bybit member holding a non-stable coin (read-only SQL over `allocator_holdings` joined to the composite's member keys); the census above found only id-17-BYBIT-1 among live keys.
5. **P-7 wording.** Does "the book names the date from which each new rule applies" require an in-product date for a change to how derived history is anchored? Recommendation: no (record in CHANGELOG and SUMMARY); owner 289 BOOKAUM if yes.

## Environment Availability

| Dependency | Required By | Available | Version | Fallback |
|------------|------------|-----------|---------|----------|
| Python venv with pytest, mypy | all gates | yes (main checkout's `analytics-service/.venv`; a worktree has none) | project pin | run from the main checkout with the worktree on `sys.path`, `-I`, cwd outside the data dirs |
| Supabase CLI (`db query --linked`) | PROD reads for the replay | yes, v2.84.2, links to PRODUCTION (marker query first, one query per call) | 2.84.2 | Supabase MCP (not connected in this session) |
| Bybit venue access | none (no live read needed) | n/a | - | the Bybit docs for field meaning |
| Docker | none (no local-stack lane is needed for these tests) | not probed | - | - |

**Missing dependencies with no fallback:** none. **Missing with fallback:** a worktree has no `.venv` (use the main checkout's by absolute path; verify `rootdir` and module resolution point at the worktree).

Venue documentation read this session (official, `bybit-exchange.github.io/docs/v5`): `account/wallet-balance`: "totalWalletBalance: Account wallet balance (USD): sum Asset Wallet Balance By USD value of each asset"; "totalEquity: Account total equity (USD): sum Asset Equity By USD value of each asset"; coin `equity` = "Asset Wallet Balance + Asset Perp UPL + Asset Future UPL + Asset Option Value"; coin `borrowAmount` = "spot liabilities + derivatives liabilities"; "By default, currency information with assets or liabilities of 0 is not returned"; no retention stated. [CITED: bybit-exchange.github.io/docs/v5/account/wallet-balance] `account/transaction-log`: "It supports up to 2 years worth of data"; "If both are passed, the rule is endTime - startTime <= 7 days"; `limit` 1-50; `cashFlow` "Cash flow from events such as closing a position, 8-hour session settlement for USDC Perp and Futures, or transfers. It excludes trading and funding fees"; `change` = "cashFlow + funding - fee"; `currency` "The settlement coin, such as USDC, USDT, BTC, or ETH"; the page does not list `type` values. [CITED: bybit-exchange.github.io/docs/v5/account/transaction-log] `enum`: `CURRENCY_BUY`/`CURRENCY_SELL` "Currency convert, and the liquidation for borrowing asset(UTA loan)". [CITED: bybit-exchange.github.io/docs/v5/enum] `position/close-pnl`: 7-day window rules; `category` lists `linear` and `inverse` (no spot, no options; options are a separate "Get Closed Options Positions (6 months)" endpoint); `cumEntryValue` "Cumulated Position value", `cumExitValue` "Cumulated exit position value", `openFee`, `closeFee`, `createdTime` "The created time (ms)". [CITED: bybit-exchange.github.io/docs/v5/position/close-pnl] `asset/deposit/deposit-record`: "endTime - startTime should be less than 30 days"; no general depth stated. `asset/transfer/inter-transfer-list`: 7-day span; no retention stated. Fields the code reads: closed-pnl `cumEntryValue`, `cumExitValue`, `openFee`, `closeFee`, `side`, `createdTime` (`exchange.fetch_daily_pnl`, Bybit branch: `realized_ex_funding = position_pnl - open_fee - close_fee`); transaction-log `id`, `type`, `currency`, `transactionTime`, `change` else `cashFlow` (`bybit_unified_flows.normalise_unified_flow_row`); wallet-balance `walletBalance` per coin through ccxt `balance["total"]` (anchor), and `totalEquity`, `totalWalletBalance`, `borrowAmount` (mark read). **Why the venue data shape the bug:** closed-pnl never carries spot or conversion P&L, and a conversion is no `TRANSFER_*` row, so a wallet that changes composition changes neither the P&L stream nor the flow list while it changes a stable-only anchor.

## Validation Architecture

(`workflow.nyquist_validation` is `true` in `.planning/config.json`.)

### Test Framework
| Property | Value |
|----------|-------|
| Framework | pytest (analytics-service), mypy --strict in CI |
| Config file | `analytics-service/pyproject.toml` |
| Quick run command | `cd analytics-service && pytest tests/test_upnl_venues.py tests/test_exchange.py tests/test_nav_marks_l4_read.py tests/test_allocator_equity_inception.py -q` |
| Full suite command | `cd analytics-service && pytest -q` (mypy: `cd analytics-service && mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py`) |

### Existing tests that pin the relevant behaviour
- Rule (must stay GREEN, unedited): `tests/test_allocator_equity_inception.py` (`test_non_adjacent_pre_window_flow_keeps_out_of_window_flow`, `test_a_bybit_opening_deposit_the_day_before_the_first_return_is_not_out_of_window`, `test_a_deposit_two_days_before_the_first_return_stays_out_of_window`, `test_job_exempts_a_bybit_opening_deposit_end_to_end`, `test_job_threads_tiny_base_days_to_the_out_of_window_count`).
- Writer: `tests/test_nav_twr.py`, `tests/test_transforms.py`, `tests/test_broker_dailies.py`, `tests/test_derive_broker_dailies_dualmode.py`, `tests/test_nav_marks_apply.py` (all unedited, GREEN).
- Anchor scope (FLIP, never delete, per the 231 convention): `tests/test_upnl_venues.py::test_non_stable_collateral_stays_out_of_the_bybit_anchor`; `tests/test_exchange.py::_BYBIT_STABLE_ARMS` arms `no-stable-coin`, `none-non-stable-ignored`, `garbled-non-stable-ignored` (the first is `(None, False)` today); `tests/test_nav_marks_l4_read.py::test_the_dry_run_sequence_reaches_the_verdict_the_derive_stores` case `mixed-basis` (Bybit leg); also read `test_bybit_two_tuple_and_four_tuple_anchor_agree`, `test_fetch_usdt_balance_stays_usdt_on_a_mixed_stable_bybit_balance` (must stay GREEN: `fetch_usdt_balance` is untouched, `api_keys.account_balance_usdt` does not move) and `test_a_stable_mixed_bybit_account_is_markable_while_binance_keeps_the_usdt_basis`.

### Phase Requirements -> Test Map
| Req ID | Behavior | Test Type | Automated Command | File Exists? |
|--------|----------|-----------|-------------------|-------------|
| PROOF-01 / SC-2 | A Bybit account that moves capital from stable coins into a non-stable coin keeps its opening flows in window (first return day within one day of the opening deposit; no `out_of_window_flow`) | unit (real `fetch_account_equity_and_upnl_usd` on a fake ccxt object + `combine_realized_and_funding` + `replay_key_equity`) | `cd analytics-service && pytest tests/test_bybit_anchor_scope.py -q` | no, Wave 0 |
| PROOF-01 / SC-2 | The pre-mark series is invariant to later changes of the live wallet's composition and of a non-stable coin's price | unit through the derive harness (`_derive` in `test_nav_marks_l4_read.py`) | `cd analytics-service && pytest tests/test_bybit_first_mark_freeze.py -q` | no, Wave 0 |
| PROOF-01 / SC-3 | Only Bybit changes: OKX, Binance, sFOX, MT5 calls to the combine and to `apply_marks` are argument-identical with stored marks present | spy unit test | `cd analytics-service && pytest tests/test_bybit_first_mark_freeze.py -k "other_venues" -q` | no, Wave 0 |
| SC-2 | Anchor helper arms (non-stable priced; unpriced non-dust refused; dust dropped; negative non-stable refused; 429 propagates) | unit | `cd analytics-service && pytest tests/test_exchange.py -k "bybit_stable_wallet_arms or bybit_wallet" -q` | partly (flip) |
| SC-2 | The mark and the anchor agree on a BTC-collateral Bybit account (marks resume once 301 lands); Binance unchanged | unit | `cd analytics-service && pytest tests/test_nav_marks_l4_read.py -q` | partly (split) |
| SC-1 | The rule is untouched | unit | `cd analytics-service && pytest tests/test_allocator_equity_inception.py -q` | yes |

### Named gates, neuter edits and the arm that must go RED first
1. **`test_bybit_btc_collateral_keeps_the_opening_flows_in_window[converted-to-btc]`** (plan 01). Fixture (synthetic, no PROD value): a stream of daily P&L and funding rows of modest size, deposits on day 0 and day 3, a withdrawal late, and a final wallet of `{USDT: small, BTC: q}` with `fetch_ticker` returning a price, so the stable-only anchor is a small fraction of the account. Assert the combine's first non-NaN return day is at most one day after the first deposit and `replay_key_equity` has no `OUT_OF_WINDOW_FLOW`. Also an arm `[stable-only]` (no BTC) that is GREEN before and after (control). **Neuter:** make the helper return the stable sum only (skip the non-stable pricing, i.e. the pre-fix body). **Expected RED:** arm `converted-to-btc`, assertion naming `out_of_window_flow`.
2. **`test_bybit_pre_mark_series_ignores_the_live_wallet[btc-price-moves-30pct]`** (plan 02). Same stored first mark and ledger; run the derive twice with live wallets of different composition and with the non-stable price at 0.7x/1.0x/1.3x; assert the pre-first-mark `csv_daily_returns` payload is byte-equal across runs and the seam row equals `apply_marks`' value on the frozen chain. **Neuter:** make the Bybit gate false (live anchor). **Expected RED:** arm `btc-price-moves-30pct` (and `conversion`). This is the gate that fails under "anchor scope alone", which is why it exists.
3. **`test_first_mark_freeze_places_a_flow_on_and_after_S`** (plan 02). Synthetic arms with a flow dated `S` and `S+1` whose instant falls before the mark's read; assert the frozen chain plus `apply_marks` reproduces the stored mark level exactly (`placed_flow_instants`, not a reimplementation). **Neuter:** truncate the flows at `S-1`. **Expected RED:** arm `flow-on-S`.
4. **`test_other_venues_call_the_combine_unchanged_with_marks`**. Spy on `combine_realized_and_funding` and `apply_marks` for OKX, Binance, sFOX and MT5 with stored marks; assert argument-identity with a recorded baseline. **Neuter:** remove the `venue == "bybit"` gate. **Expected RED:** arm `okx`.
5. **Flipped pins**: `test_non_stable_collateral_enters_the_bybit_anchor_priced` (renamed from `..._stays_out_of_the_bybit_anchor`), the new `_BYBIT_STABLE_ARMS` arms (`non-stable-priced`, `non-stable-unpriced-refused`, `non-stable-dust-dropped`, `negative-non-stable-refused`, `ticker-429-propagates`), and the `mixed-basis[bybit]` markable case with `mixed-basis[binance]` still `wallet_basis_mismatch`. **Neuter:** revert the helper. **Expected RED:** the flipped pin first.
6. **Rule gates unedited**: run `tests/test_allocator_equity_inception.py` before and after, GREEN both times (the proof that no rule moved).

Each gate is recorded in the plan SUMMARY with: the neuter edit, the command, the verbatim RED line naming the arm, the byte restore (`cp` back from a backup, then `cmp`), and the verbatim GREEN line.

### Evidence plan (criteria 2 and 3, local, PROD-read, never tracked)
- **Census (read-only, re-measured at plan time):** live Bybit keys and whether their latest spot holdings include a non-stable coin; expected one key (this one). Query shape: latest `asof` per `api_key_id` from `allocator_holdings` for venue Bybit joined to `api_keys` (`is_active`, `disconnected_at`) grouped by `holding_type` and stable/non-stable. Keys with a disconnected Bybit key run no derive, so their stored rows are inputs the change never reads.
- **id-17 before/after:** replay the key with the production functions: before (live stable anchor) must reproduce `out_of_window_flow` (control); after plan 01 (all-asset anchor) and after plan 02 (first-mark anchor) must return no degrade reason; print the first return day, NaN-day count and maximum |r| for each candidate, including day 0, and the fragility margin (first valid day versus anchor) so a reader sees plan 01 alone is price-sensitive and plan 02 is not.
- **The other five books:** their `key_inputs` and `csv_daily_returns` are byte-identical inputs to the compose before and after (no key of theirs reaches the changed code), so the replayed `equity_curve` is byte-equal; `cmp` the replay outputs. A re-run after the next nightly derive and compose is the human_needed reading (PROD writes are reported, not made).
- **MT5:** state byte-identity by construction (no MT5 path touched) and by the spy test; no 155.2 hold.

### Sampling Rate
- **Per task commit:** the quick command above plus the new test file.
- **Per wave merge:** `cd analytics-service && pytest -q` and the mypy command.
- **Phase gate:** full suite green, mypy clean, all PROOF-01 records in the SUMMARY, before `/gsd-verify-work`.

### Wave 0 Gaps
- [ ] `tests/test_bybit_anchor_scope.py` - the conversion fixture and its control arm (gate 1)
- [ ] `tests/test_bybit_first_mark_freeze.py` - freeze invariance, flow-on-S, other-venue spies (gates 2-4)
- [ ] flip and split the three existing pins named above
- [ ] a fake ccxt Bybit exchange with `fetch_balance`/`fetch_ticker` exists in `tests/test_upnl_venues.py` (`_fake_bybit`, `bybit_wallet_balance`, `bybit_coin`, `real_bybit_parse_balance`); reuse it, do not rebuild

## Security Domain

(`security_enforcement` is not set to false in config; treated as enabled.)

### Applicable ASVS Categories

| ASVS Category | Applies | Standard Control |
|---------------|---------|-----------------|
| V2 Authentication | no (read-only venue key, existing) | n/a |
| V3 Session Management | no | n/a |
| V4 Access Control | no (service role; no new table or policy) | n/a |
| V5 Input Validation | yes (the venue balance response is untrusted input) | Existing fail-loud parsing: finite-float checks, `(None, True)` on malformed, never parse a garbled non-stable quantity that is dust |
| V6 Cryptography | no | n/a |
| V7 Error Handling and Logging | yes | Class-only, scrubbed logs (`scrub_freeform_string`, exception class name only); never a coin symbol, amount or key id in a log line (T-13/T-73-02); counts and closed tokens only |

### Known Threat Patterns
| Pattern | STRIDE | Standard Mitigation |
|---------|--------|---------------------|
| Request signature in an exception string | Information disclosure | `scrub_freeform_string`, class name only (existing helper contract, pinned by `deadbeef` assertions) |
| Account-size leak through a log or a flag | Information disclosure | Flags carry bools and counts only; no USD amounts in `data_quality_flags` (T-73-02) |
| Venue rate limit turned into a silent partial anchor | Denial / integrity | `RateLimitExceeded` propagates (shared rule re-raises); an unpriced non-dust coin is `(None, True)`, never a smaller anchor |
| PROD values in tracked text | Information disclosure | Amount classes only; fixtures are synthetic; PROD-read scripts stay in the scratchpad |

## Sources

### Primary (HIGH confidence)
- In-repo source read this session at `6da6a2eb4`: `analytics-service/services/job_worker.py` (derive, ccxt branch, marks seam, csv write, key_inputs epilogue), `broker_dailies.py`, `transforms.py`, `nav_twr.py`, `exchange.py` (anchor helpers, `fetch_daily_pnl` Bybit branch), `bybit_unified_flows.py`, `equity_reconstruction.py` (`_read_bybit_uta_mark`, `_price_wallet_totals`, `_drop_bybit_dust_unpriced`), `nav_marks.py` (`build_mark_read`), `nav_marks_apply.py` (rules 1-15), `allocator_equity_derive.py` (`_BLOCKING_REASONS`, `FULL_HISTORY_VENUES`, `replay_key_equity`), `account_unit.py`.
- PROD, read-only through the Supabase CLI, marker query first (database comment named PRODUCTION), one query per call: `allocator_equity_derived` (`key_inputs:<key>`), `csv_daily_returns`, `api_key_nav_marks`, `strategy_analytics`, `trades` (`daily_pnl`), `funding_fees`, `allocator_holdings`, `compute_jobs`, trigger list of `csv_daily_returns`.
- Offline replays with the production functions (`combine_realized_and_funding`, `replay_key_equity`) on those inputs.
- [CITED: bybit-exchange.github.io/docs/v5/account/wallet-balance], [CITED: .../account/transaction-log], [CITED: .../position/close-pnl], [CITED: .../enum], [CITED: .../asset/deposit/deposit-record], [CITED: .../asset/transfer/inter-transfer-list]

### Secondary (MEDIUM confidence)
- `.planning/milestones/v1.22-phases/231-*/231-CONTEXT.md`, `231-06-SUMMARY.md`, `231-VERIFICATION.md` (the recorded VREAD-01 scope decision); `.planning/phases/287-*/287-BASELINE.md`, `287-FINDINGS.md` (FIND-03/04, the pseudonyms).

### Tertiary (LOW confidence)
- A1/A2 inferences above.

## Metadata

**Confidence breakdown:**
- Cause: HIGH. Reproduced to the day set, the flag set and the daily values, plus a non-fitted check (three `dropped_day_pnl` amounts equal to the cent).
- Fix location and shape: HIGH for plan 01; MEDIUM-HIGH for plan 02 (flow placement near `S` is not exercised by PROD data).
- Venue event of 2026-11-30/12-01: MEDIUM (A1).
- Pitfalls: HIGH (each measured or read in code).

**Research date:** 2026-12-20
**Valid until:** re-measure PROD facts at plan time (criterion 1); the code anchors are bound to `6da6a2eb4`.
