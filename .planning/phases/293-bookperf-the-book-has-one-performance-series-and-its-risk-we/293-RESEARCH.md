# Phase 293: BOOKPERF - Research

**Researched:** 2026-12-21
**Domain:** Python compose attribution (analytics-service) + TypeScript factsheet/glance/risk re-sourcing (Next.js app), no new packages, no migration
**Confidence:** HIGH on the compose identity and the TS wiring (read at HEAD, probe-run); MEDIUM on 155.2 interplay and on the exact 289 merge state (289 is unpushed)

<user_constraints>
## User Constraints (from CONTEXT.md)

Copied from `293-CONTEXT.md`. Every item marked [ASSUMPTION - founder to confirm] there is an unconfirmed agent default, not a founder ruling.

### Locked Decisions

Every decision below that the ROADMAP or the 288 UI-SPEC did not already settle was taken by the phase agent as its recommended default, because the founder could not be asked during the autonomous run (coordinator instruction, 2026-12-21). Each is marked **[ASSUMPTION - founder to confirm]** and is listed in the phase hand-back. A founder answer that differs replaces it here and in ROADMAP Phase 293 (deviation policy).

#### Measured inputs (PROD, 2026-12-21, Supabase MCP, marker query answered PRODUCTION; read only)
- FIND-10 as relayed by the coordinator is a source defect, not a window defect: the 287 screen book id-17 stores `payload.returns` whose compounded product from 2026-01-01 is **+80.94 %**, exactly the factsheet's figure. The glance's +11.46 % is the TypeScript holdings-weighted blend. So the factsheet engine already computes a true YTD slice; PERF-01 is a re-source of the glance onto it.
- `payload.key_terminals` is **absent on all six PROD book payloads** (computed 2026-12-21 01:55-02:05Z). PR #1555 (289 backend) merged 2026-12-21 09:27Z, after that compose. Terminals first appear after the next nightly compose that runs on a Railway build containing #1555. Every 293 reader must render a defined state on a pre-289 payload (see EXPO-03 below).
- Whole-record compounded returns on three books read +3,768 % to +291,506 % with flags `skipped_nonpositive_denominator`, `emptied_stretch`, `window_truncated`. Not this phase's defect (the series itself is 289/300's and the founder UAT's, 298); recorded so the planner does not treat the whole-record factsheet figures as an oracle.

#### One series (PERF-01)
- The glance takes `YTD TWR`, `Sharpe` and `Max DD 12m` from the **same `FactsheetPayload`** the Overview factsheet renders (built once by `buildAllocatorPortfolioFactsheetPayload` from `equityDailyReturns`), never from a second computation over the same returns. A test fails if the glance reads any other engine, and it is shown RED by pointing the glance back at `liveBaselineMetrics` (PROOF-01). - **Reversibility:** costly - every glance consumer and the 289 S2 Total row (OI-5: "reads the same value the glance cell reads") follow this source.
- Windows are anchored to the composed series' **last day**, never the client or server clock: YTD = from Jan 1 of the last return day's UTC year; 12m = the factsheet's own trailing-year window. The stored contributions (below) use the same anchor, so render-time and compose-time figures agree across the year roll on 2027-01-01. [ASSUMPTION - founder to confirm]
- Precision: the glance prints at the factsheet formatter's precision (G3, founder ruling 2026-12-20, "1 decimal, match factsheet"). The glance caption replaces `BOOK_FIGURES_SERIES_CAPTION` with the S4 caption verbatim (G6).
- While the book is rebuilding or untrustworthy the glance's Return and Risk cells read `-` (288 §S4 "History rebuilding", which closes FIND-11's glance half). The all-or-nothing `allActiveKeysHavePerKeyDailies` blank rule stops governing the glance.
- **Scenario live strip stays on its own engine** (288 G3 left this to 293). `liveBaselineMetricsFromPerKeyDailies` keeps its Scenario readers; only the glance stops reading it. It is deleted only if the planner proves no reader remains. [ASSUMPTION - founder to confirm]
- `TODOS.md` "Overview 'your live book' baseline: consider a partial-blend baseline" (Phase 151 Q6) is closed by this phase (the glance reads the composed series, which is partial-coverage by construction) and deleted in the ship PR, named in the CHANGELOG (V-4 (b)).

#### Contribution YTD (288 §S2, "added by Phase 293 (PERF-01, SC-1)")
- Computed in the Python compose (`analytics-service/services/allocator_equity_compose.py`) from the same prior-day USD levels the book return uses: daily contribution `w_{k,t-1} x r_{k,t}`, then **linked** over the YTD window so the per-key contributions add up exactly to the compounded YTD TWR of `payload.returns`. - **Reversibility:** costly - a persisted `payload` field read by the UI; changing the method or shape needs a coordinated compose + reader change and a nightly recompute.
- Linking method: **Carino** (logarithmic) linking, with the zero-return limit handled analytically (k = 1 when a period return is 0). Alternatives considered: GRAP / Menchero. [ASSUMPTION - founder to confirm; displayed money figure]
- Payload shape: a new top-level list (e.g. `key_contributions: [{api_key_id, contribution_ytd, ytd_from}]`) present on every payload (`[]` when there is no series), written for **every key that contributed any YTD day, departed keys included**, not folded into `key_terminals` (terminal membership means "in AUM"; a departed key has history but no terminal). The planner fixes the exact field names.
- Oracle (PROOF-01, independent invariant): Σ stored contributions = Π(1+r_t) - 1 over the YTD window of the stored `payload.returns` (to a stated float tolerance); a one-key book's contribution equals its own YTD return. Neither oracle calls the linking code.
- **Departed keys' YTD contribution in S2** (a design gap: 288 §S2 says the Total row's Contribution is "the sum of the contributions" and equals the YTD TWR, but S2 has no row for a departed key, which sits in S3). Default: the Total row prints the full linked sum (= YTD TWR), and when departed keys contributed, one muted caption under the table reads `Includes {±x.x} pts from keys no longer in your allocation.` [ASSUMPTION - founder to confirm; new user-visible copy, drafted by the phase agent]
- The S2 Contribution YTD column itself (UI) is built into 289's `AumByStrategyTable`, which is on the unpushed `phase-289-bookaum` branch. That plan is **gated on 289's UI PR merging to main**; it is not duplicated.

#### Annualisation follows the legs (PERF-02)
- The legs are **every key that contributes any day to the composed series**, departed history included (the series is what is annualised). A pure-MT5 book whose history includes a crypto key annualises on 365. [ASSUMPTION - founder to confirm]
- Per leg, the shipped venue rule (155.2 G2, "the venue decides each leg's risk clock", `queries.ts`): MT5 -> traditional (252), every other venue -> crypto (365); any crypto leg -> 365 for the book (house convention). Derived from the leg roster, never a literal: `ALLOCATOR_PORTFOLIO_ASSET_CLASS = "crypto"` is retired, and `AlphaBetaDecomposition` reads the same derived value so the two cannot drift. CAGR/returns stay on the calendar clock.
- **An MT5 account denominated in BTC** keeps the venue rule (252), as shipped code does today. Its USD series moves with BTC on weekends, which argues for 365 by frequency. [FOUNDER QUESTION - default taken: venue rule, 252; reported in hand-back]
- 299 extends the rule with CSV legs by `strategies.asset_class` (unknown -> crypto); 293 leaves a seam for it, nothing more.

#### Freshness stamp (PERF-03)
- The Overview factsheet's `computedAt` is `derivedCurveComputedAt` (`allocator_equity_derived.computed_at`); the `?? new Date().toISOString()` fallback in `src/lib/factsheet/allocator-portfolio-payload.ts` is removed.
- When no compute time exists, the payload carries the shipped `NEVER_COMPUTED_STAMP` (`src/lib/factsheet/never-computed-stamp.ts`), which `FreshnessChip` already renders as `Computed · not yet` / `N/A`. No new copy, and `FactsheetPayload.computedAt` stays a non-null string, so strategy factsheets that share the builder are untouched. The planner confirms the Overview mount actually shows that chip (it mounts `FactsheetBody` with `hideHeader`); if it does not, the S4 caption's `Computed {…}` is the stamp and is omitted, never clock-filled, when absent.

#### Risk weights (EXPO-03)
- `RiskDecomposition` weights = each key's `key_terminals[].level_usd` ÷ Σ over the decomposed keys, the capital share the day before the next return (288 §S7). A key with capital and no holdings rows (e.g. Deribit, held in the book under P-13) gets its capital weight. Header `Weight (capital share)`. The test must fail first on today's holdings-weighted code (SC-4).
- Key set: keys with a terminal and per-key daily returns. A key with a terminal but no per-key returns cannot be decomposed and is named, not silently dropped (planner reuses an existing limitation line or flags new copy).
- **No holdings fallback and no silent equal weights.** On a payload without `key_terminals` (every PROD payload until the next nightly after the #1555 deploy) the decomposition renders its not-available state, never holdings weights (same rule as 288 §S2 "Never a holdings-based substitute"). [ASSUMPTION - founder to confirm: the not-available line is chosen by the planner from shipped copy; new copy is flagged]
- **Correlation half of SC-4:** Pearson correlation carries no weight. EXPO-03 is read as: the correlation matrix covers the **same key set** as the decomposition (every key with capital in the book, holdings rows or not), instead of the holdings-derived set. [ASSUMPTION - founder to confirm this reading]

#### Delivery and the 155.2 freeze (P-12 as widened 2026-12-20)
- Slice: (1) an analytics-service PR adding the contribution field (and nothing that changes a displayed figure); (2) an app PR re-sourcing the glance, the leg clock, the freshness stamp and the decomposition weights; (3) the S2 Contribution YTD column, gated on 289's UI PR. The planner may merge (2) and (3) if 289 lands first, and must split (2) further if its gates call for it.
- Recommendation on P-12, the ruling being the founder's: PR (1) is **not held** (an additive payload field; no displayed MT5 figure moves - the 294 PR-1 ruling, "Not P-12, merge it", is the precedent). PRs (2) and (3) are **HELD until 155.2 passes**: they move the glance, annualisation and risk figures of books holding MT5 keys, and P-12 names PERF-03 explicitly. Each is opened with CI green and its hold stated.
- analytics-service changes pass `mypy --strict`; no migration is expected (payload is jsonb). If one becomes needed, it ships alone with clean `migration-reviewer` and `rls-policy-auditor` passes (V-3).

#### Decided autonomously
- [One series] Q: "Where is the glance figure computed?" -> Selected: "in TypeScript from the shared FactsheetPayload, not stored by Python" - the factsheet engine already computes these windows client/server-side; no stored field to migrate.
- [Contribution] Q: "Which per-key return feeds the contribution?" -> Selected: "the compose's own USD per-key returns and prior-day levels" - internal to the compose; the S2 own-return column (289) keeps its source.
- [Annualisation] Q: "Where is the leg clock derived?" -> Selected: "TypeScript, from the composed key roster and `api_keys.exchange`, through one exported helper used by the factsheet build and AlphaBeta" - a helper swap, no persisted contract.
- [Tests] Q: "Test layers?" -> Selected: "pytest for the compose field and its oracle; vitest for glance/factsheet parity, leg clock (one test per arm), stamp and weights; each gate neutered -> RED -> byte restore -> GREEN" - test-only.

### Claude's Discretion
- Exact payload field names, the module that hosts the leg-clock helper, the not-available line for decomposition on a pre-289 payload (from shipped copy where one fits).

### Deferred Ideas (OUT OF SCOPE)
- Whole-record compounded returns of +3,768 % to +291,506 % on three PROD books (flags `skipped_nonpositive_denominator`, `emptied_stretch`): a series-quality question for 298 BOOKUAT or a booked phase, not 293.
- Scenario live strip on the composed series: not done here (G3 left to 293; kept on its own engine).
- MWR / Modified Dietz scalars: stay unpublished (Future Requirements).
</user_constraints>

<phase_requirements>
## Phase Requirements

| ID | Description | Research Support |
|----|-------------|------------------|
| PERF-01 | The allocator sees one performance series for the book; the Overview glance and the factsheet agree. | Glance re-sourced onto the one `FactsheetPayload` (section "PERF-01 wiring"); per-key contributions computed inside `portfolio_returns`' own loop so they sum exactly to the stored `r` (section "Q1"); Carino linking probe-verified (section "Q2"). |
| PERF-02 | Annualisation follows the legs: any crypto leg means 365, a pure MT5 book means 252. | The stored payload has NO list of all contributing keys, so the backend PR must also persist a roster (section "Q4"); one helper over `assetClassForExchange` + `blendPeriodsPerYear`; the empty-roster trap. |
| PERF-03 | The factsheet's freshness stamp shows when the book was actually computed, never the page's load time. | Two retirements (the `analytics?.computed_at` argument and the `new Date()` fallback); the two surfaces that print it on Overview (section "Q5"). |
| EXPO-03 | Risk decomposition and correlation weight each key by its USD level in the book, so a key with no holdings rows is weighted by its capital, not 0. | Reader for `key_terminals` exists only on 289's branch (section "Q6"); weights adapter in `book-risk-input.ts`; UI-SPEC key-set table. |
</phase_requirements>

## Summary

The three hard questions resolve cleanly. **(1) The attribution identity holds exactly at HEAD**, as long as the per-key contributions are accumulated inside `portfolio_returns`' own loop (the only source of `payload.returns`), with the same level lookup, carry rule, rotation set and exclusions, and folded from units (`k#holeN`) to owner keys through the compose's `parent` map. A scratch plugin wrapped `portfolio_returns` over 9 existing compose test files (165 compose calls, 2,366 stored days, 569 multi-key days, 63 departed-key calls, 9 hole-segmented calls, 8 skipped-denominator days, 7 undefined-return days): the per-day gap Σ_k c_{k,t} − r_t never exceeded 3.5e-18, and the Carino-linked sum matched Π(1+r)−1 to a relative 1.4e-14. **(2) The leg roster is NOT in the stored payload.** `key_terminals` names last-day holders only, the exit lists are partial, and `inputs.n_keys` is a count, so PERF-02's "every key that contributes any day, departed included" cannot be derived in TypeScript from what is stored. CONTEXT's "no persisted contract" for the leg clock is therefore wrong in one respect: the backend PR must also persist the roster (key ids only; the venue join to `api_keys.exchange` stays in TypeScript and is sound, because 294's tombstone keeps the `exchange` column). **(3) The glance is a pure re-source**: `buildAllocatorPortfolioFactsheetPayload` is already built above the early return in `AllocationDashboardV2`, so the glance can read `strategyMetrics.ytd`, `.sharpe` and a `windowView` trailing-year `max_dd` from it.

Delivery shape: the Python PR (contributions + roster, rows byte-identical) is not held; every app edit that changes a printed value (glance source, stamp, clock, weights, contributions column) is held until 155.2 passes. Most app plans that touch `GlancePanel.tsx`, `AllocationDashboardV2.tsx`, `book-figures.ts`, `degrade-warnings.ts` and `queries.ts` must wait for 289's UI PR, because 289's unpushed branch rewrites all of them and is also the only place `readKeyTerminals` / `keyTerminals` exist.

**Primary recommendation:** accumulate contributions in `portfolio_returns` (one loop, one source), link them with Carino over the YTD window of the emitted rows, persist `key_contributions` plus a `return_legs` roster, then re-source the glance from the one `FactsheetPayload` and derive the book clock from the roster through one helper that treats an empty or unknown roster as 365.

## Architectural Responsibility Map

| Capability | Primary Tier | Secondary Tier | Rationale |
|------------|-------------|----------------|-----------|
| Per-key daily contribution and its YTD linking | API / Backend (analytics-service compose) | Database (jsonb payload) | Needs prior-day USD levels that only the compose holds; stored once so the UI never recomputes a contribution (UI-SPEC "Reads"). |
| Leg roster (which keys contributed any day) | API / Backend (compose) | Frontend server (venue join) | Only the compose knows who contributed; the venue is `api_keys.exchange`, read by the dashboard producer. |
| Book clock (252 vs 365) | Frontend server (`derivePhase07Fields` / one helper) | Browser (builder, AlphaBeta read the result) | Pure function of roster ids and `api_keys.exchange`; the result rides the payload so builder and AlphaBeta cannot drift. |
| Glance YTD / Sharpe / Max DD 12m | Browser (derived from `FactsheetPayload`) | — | The factsheet engine already computes them; no stored field. |
| Freshness stamp | Frontend server (`derivedCurveComputedAt`) | Browser (renders it) | `allocator_equity_derived.computed_at` is already on the payload. |
| Capital-share risk weights | Browser (`bookRiskInput` adapter) | Frontend server (terminals reader) | Weights are a pure ratio of stored terminals; risk widgets compute in the browser. |
| Contribution YTD column | Browser (289's `AumByStrategyTable`) | — | Renders stored values matched by `api_key_id`; gated on 289. |

## Standard Stack

### Core
| Library | Version | Purpose | Why Standard |
|---------|---------|---------|--------------|
| (none new) | — | No package is added by this phase (UI-SPEC "Registry Safety": "No package is added, and no banned package is touched.") | All work is in repo modules: `services/allocator_equity_compose.py`, `src/lib/factsheet/*`, `src/lib/closed-sets.ts`, `widgets/risk/*`. |

### Supporting (existing, already in the repo)
| Module | Purpose | When to Use |
|--------|---------|-------------|
| `src/lib/closed-sets.ts::assetClassForExchange`, `blendPeriodsPerYear`, `annualizationPeriods` | The one venue -> class -> clock rule (155.2 G2) | The leg-clock helper composes these; never a local 365/252 ternary. |
| `src/app/factsheet/[id]/v2/basis-context.tsx::windowView` | The factsheet's own windowed derive | Glance `Max DD 12m`. |
| `src/lib/figure-gate.ts::figureRecord/gateAnnualized/gatedValue` | The 194 D-15 Sharpe gate | Glance Sharpe, from `payload.figureRecord`. |
| `src/lib/factsheet/display-sign.ts` (`formatSignedPercent`, `formatUnsignedPercent`, `signTone`, `drawdownTone`, `formatFixedSigned`) | Glance and contribution formatting | UI-SPEC pins the exact calls. |
| `src/lib/factsheet/never-computed-stamp.ts` | `NEVER_COMPUTED_STAMP` / `isNeverComputedStamp` | PERF-03. |
| `analytics-service` pytest + `mypy --strict` | Test and type gates | Python PR. |

### Alternatives Considered
| Instead of | Could Use | Tradeoff |
|------------|-----------|----------|
| Carino linking (CONTEXT default, founder to confirm) | Frongello-style wealth-weighted attribution `C_k = Σ_t c_{k,t}·V_{t-1}` (`V` = running product of `1+r`) | Also sums exactly, no logarithm, no division by `K`, defined for any `r_t`, so it needs no `r <= -1` refusal arm. It weights later days by accumulated wealth, so per-key shares differ from Carino (probe: two-day case a +10.25 pts vs +10.00 pts). Do not mix the two methods (Rule 7). `[CITED: gghez.github.io/pybrinson/guides/linking/]` states Carino needs every period return above -100% and that Frongello tolerates deep negatives. |

**Installation:** none.

**Version verification:** not applicable (no packages). Local toolchain measured: Python 3.14.3 (CI and `pyproject.toml` pin `python_version = "3.12"` for mypy), pytest 9.0.2, pandas 3.0.1, Node v24.24.0. `[VERIFIED: tool output this session]`

## Package Legitimacy Audit

No external package is installed by this phase, so the gate has nothing to run. **Packages removed due to SLOP verdict:** none. **Packages flagged SUS:** none. Do not add a charting, math or finance-attribution library: the linking is ~25 lines and has a closed-form oracle.

## Architecture Patterns

### System Architecture Diagram

```
 nightly derive per key (csv_daily_returns, key_inputs rows)
          |
          v
 run_derive_allocator_equity_job -> compose_allocator_equity
          |
          |  per-key USD levels (replay_key_equity) -> units (k, k#holeN)
          v
 portfolio_returns(per_key_equity, per_key_returns, departed, dropped)   <- ONE loop
          |   for each emitted day t:  w = E_{k,t-1}/Σ E_{.,t-1};  r_t = Σ w·r_k
          |   NEW: record c_{unit,t} = w·r_unit in the SAME loop (same exclusions)
          +--> rows: [{date, r}]  ------------------------------> payload.returns   (unchanged bytes)
          +--> c_{unit,t} --fold unit->owner via `parent`--> link over YTD window (Carino)
                                   |                          NEW payload.key_contributions
                                   +-- roster of owners with >=1 day  NEW payload.return_legs
          v
 allocator_equity_derived (jsonb)  --read-->  getMyAllocationDashboard / derivePhase07Fields
          |                                       |- equityDailyReturns, derivedCurveComputedAt (exist)
          |                                       |- keyTerminals (289 branch only)
          |                                       |- NEW keyContributions, bookAssetClass(roster, api_keys.exchange)
          v
 AllocationDashboardV2 (client)
   |- buildAllocatorPortfolioFactsheetPayload(equityDailyPoints,
   |        {computedAt: derivedCurveComputedAt ?? NEVER_COMPUTED_STAMP, assetClass: bookAssetClass, dailyReturns})
   |          -> ONE FactsheetPayload
   |- GlancePanel   <- ytd, sharpe(gated by payload.figureRecord), max_dd of windowView(trailing 365d)
   |- FactsheetBody <- same payload (TermsPanel 'Factsheet computed' row)
   |- RiskTabPanel -> bookRiskInput -> capital-share weights from keyTerminals -> RiskDecomposition (+ weight table)
   +- AumByStrategyTable (289) <- keyContributions, Total = glance YTD   [after 289 UI PR]
```

### Recommended Project Structure
```
analytics-service/services/allocator_equity_compose.py   # portfolio_returns gains per-day contributions; compose links + writes
analytics-service/tests/test_allocator_equity_contributions.py   # NEW (Wave 0)
src/lib/book-asset-class.ts                              # NEW: bookAssetClass(legIds, exchangeById) helper (+ .test.ts)
src/lib/book-performance.ts                              # NEW: defensive readers (readKeyContributions, readReturnLegs) + field-name constants
src/app/(dashboard)/allocations/lib/book-glance.ts       # NEW: pure derivation of the three glance figures from a FactsheetPayload
src/__tests__/book-performance-literal-pin.test.ts       # NEW: Python <-> TS field-name pin (pattern: tiny-base-literal-pin.test.ts)
```

### Pattern 1: contributions accumulated in the book-return loop
**What:** `portfolio_returns` already computes `numer += equity_prev * ret; denom += equity_prev` per surviving key per day. Record `c = equity_prev * ret / denom` per unit when the day emits a row.
**When to use:** always; recomputing weights elsewhere would have to re-implement `_level_on` (carry, rotation, first-day join) and the undefined-day exclusion, and any drift breaks the identity silently.
**Example:**
```python
# Source: analytics-service/services/allocator_equity_compose.py::portfolio_returns (read at HEAD); shape of the change, not final code
terms: dict[str, float] = {}          # unit -> equity_prev * ret for THIS day
...
            numer += equity_prev * ret
            denom += equity_prev
            terms[key] = equity_prev * ret
...
        rows.append({"date": day, "r": value})
        day_terms[day] = {k: t / denom for k, t in terms.items()}   # emitted days only
```
Rows must stay byte-identical (the result is a NamedTuple with defaulted extra fields so existing callers and tests are untouched; use an immutable default such as `()`, never a shared `{}`).

### Pattern 2: fold units to owners, link over the emitted YTD days
**What:** `compose_allocator_equity` calls `portfolio_returns` with unit ids (`k` and `k#holeN`); `parent[unit]` gives the owner (the `key_terminals` block at the same function does exactly this fold). Link only days that have a stored row, in the window `date >= f"{year}-01-01"` where `year` is the year of the LAST stored return row.
**Carino:** `C_k = Σ_t (k_t / K) · c_{k,t}`, `k_t = ln(1+r_t)/r_t`, `K = ln(1+R)/R`, `R = Π(1+r_t) − 1`, with the analytic limit `k(x) → 1` as `x → 0`.
**Exactness proof:** `Σ_k C_k = Σ_t (k_t/K) r_t = Σ_t ln(1+r_t) / K = ln(1+R)/K = R`. `[VERIFIED: scratch prototype this session]` max |Σ C − R| = 4.7e-15 over 2,000 random multi-key trials; a one-key book reproduces its own YTD return (0.040094 vs 0.040094).

### Pattern 3: one `FactsheetPayload`, three readers
**What:** the glance reads `payload.strategyMetrics.ytd`, `.sharpe` gated by `gateAnnualized(payload.figureRecord)`, and `windowView(payload, start, last).strategyMetrics.max_dd`.
**Example:**
```ts
// Source: compute.ts ytdCutoff + windowReturn, basis-context.tsx::windowView (read at HEAD)
export function bookGlanceFigures(p: FactsheetPayload | null) {
  if (p === null) return { ytd: null, sharpe: null, sharpeState: "null" as const, maxDd12m: null, seriesEndDay: null };
  const last = p.dates.length - 1;
  const cutoff = new Date(p.dates[last]); cutoff.setUTCDate(cutoff.getUTCDate() - 365);   // compute.ts offsetDays(365)
  const start = p.dates.findIndex((d) => new Date(d) > cutoff);                              // first index AFTER the cutoff
  const w = windowView(p, start < 0 ? last : start, last);                                   // memoise ONCE per payload
  const state = gateAnnualized(p.figureRecord);
  const fin = (v: number | null | undefined) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  return {
    ytd: fin(p.strategyMetrics.ytd), sharpe: gatedValue(fin(p.strategyMetrics.sharpe), state),
    sharpeState: state, maxDd12m: w.withheld ? null : fin(w.strategyMetrics.max_dd), seriesEndDay: p.dates[last],
  };
}
```

### Anti-Patterns to Avoid
- **Re-deriving weights outside the loop** (breaks the identity on carried, rotated, joined, undefined days).
- **Reading `payload.returns` window sums in the UI** to recompute a contribution (UI-SPEC "No UI recomputes a contribution").
- **`blendPeriodsPerYear([])`** for an unknown roster: its own comment reads `// EMPTY → 252 falls out of .some() on an empty array - no guard needed.` An absent roster must be 365 (see Pitfall 1).
- **Dropping an unowned roster id** the way `readKeyTerminals` drops unowned terminals: for the clock an unknown leg must count as crypto, not vanish.
- **Putting the new hooks after the early return** in `AllocationDashboardV2` (rules of hooks): the factsheet `useMemo` sits above `if (gate === "no_eligible_key")`; the glance memo must too.

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| Venue -> risk clock | a local `exchange === "mt5" ? 252 : 365` | `assetClassForExchange` + `blendPeriodsPerYear` (`closed-sets.ts`) | RANK-06: unknown fails to 365; the file's header forbids a second ternary. |
| Trailing-year drawdown | a hand-rolled drawdown over the last 365 returns | `windowView` | The factsheet strip uses the same derive; UI-SPEC pins string equality with it. |
| Sharpe gate | a new gate for the glance | `gateAnnualized(payload.figureRecord)` / `annualizedCell` | The glance's withheld form is the shipped one. |
| Percent / points formatting | inline `toFixed` | `display-sign.ts` helpers (one `pts` helper beside the S2 table formatters) | Rounded-zero and minus-glyph rules live there. |
| Stamp for "no compute time" | a new string | `NEVER_COMPUTED_STAMP` | Every renderer already maps it to `—`. |
| Degrade sentences | inline JSX copy | `src/lib/degrade-warnings.ts` registry + `DegradeLine` | UI-SPEC: three new ids, closed vocabulary; `degrade-warning-scan.test.ts` polices inline strings. |
| JSONB reading | trusting stored shapes | follow `readKeyTerminals` (289 branch) / `extractTrustworthyDerivedSeries`: finite numbers, strict days, whole-list-or-null | Worker-written JSONB is untrusted. |

**Key insight:** every number this phase prints already exists in a shipped engine; the work is wiring and one exact attribution identity, so any new formula is a defect.

## Runtime State Inventory

Not a rename/refactor/migration phase (additive fields and re-sourcing). Skipped by rule. One runtime-state note that does matter: every stored `allocator_equity_derived` row is rewritten by the nightly compose, so the new fields appear only after the first nightly on a Railway build containing the backend PR. Until then the readers see a legacy payload and must render the defined absent states (OI-9, OI-6).

## Common Pitfalls

### Pitfall 1: an empty or unknown roster annualises on 252
**What goes wrong:** `blendPeriodsPerYear([])` returns 252 (the header says so on purpose), and `annualizationPeriods(null)` also returns 252 (`return assetClass === "crypto" ? PERIODS_PER_YEAR_CRYPTO : PERIODS_PER_YEAR_TRADITIONAL;`). A legacy payload (no roster) would silently move every crypto book to √252.
**Why:** the two helpers disagree on "unknown" by design (RANK-06).
**How to avoid:** the new helper returns `"crypto"` for an absent/empty roster and for any roster id with no known exchange; only an all-`traditional` known roster returns `"traditional"`. One test per arm: pure MT5 -> 252; MT5 + any crypto -> 365; MT5 + unknown-exchange id -> 365; empty/absent roster -> 365.
**Warning signs:** a pre-293 payload fixture printing a different Sharpe than today.

### Pitfall 2: contributions drift from `r` on exclusion days
**What goes wrong:** a day with an undefined-return key, a skipped non-positive denominator, a non-finite input or an all-excluded day emits no row (or excludes that key from both sums). Contributions computed separately include or omit the wrong terms.
**How to avoid:** accumulate inside the loop and keep the per-day dict only for days that append to `rows` (see Pattern 1). Test arms: carried key (contributes 0, stays in the denominator), joined key (no term on its first day), undefined-return key (out of both sums), skipped day (no row, no link term), `k#holeN` units folded into the owner.

### Pitfall 3: Carino domain
**What goes wrong:** `ln(1 + r_t)` is undefined for `r_t <= -1`, and `R <= -1` kills `K`. `portfolio_returns` only guarantees `denom > 0`; the numerator is unbounded, and PROD books already carry `emptied_stretch` and returns in the thousands of percent.
**How to avoid:** a named refusal arm: any `1 + r_t <= 0`, non-finite `r_t`, or `1 + R <= 0` writes `key_contributions: []` with a counts-only warning (T-115-05: no amounts or key ids in a log) and changes nothing else. The reader maps `[]` to the UI-SPEC row "Stored contributions present but the list is empty" (cells `—`, sr-only `No contribution to show for this year yet.`). Near zero use the analytic limit below a small threshold (the probe used 1e-12 with `1 - x/2 + x*x/3`; that threshold is a design choice `[ASSUMED]`). Huge growth (`R` about 1.4e5) and near-total loss (`R` about -0.9999) both held the sum to relative 6e-16 and 5e-14 in the probe `[VERIFIED: scratch prototype this session]`. Test tolerance must be relative (`abs(Σ C − R) <= 1e-9 * max(1, |R|)`) because the whole-record PROD figures reach 1e3.

### Pitfall 4: the byte pin on the payload
**What goes wrong:** `test_allocator_equity_writer_basis.py::_stable` hashes the payload minus a strip list (`"inputs", "flags", "key_terminals", "key_omissions"`) against `_FIELDLESS_STITCHED_SHA256`. A new top-level field changes the hash.
**How to avoid:** add the new field names to the strip list exactly as 289 did, and add a sibling of `test_the_new_fields_are_the_only_new_bytes`. Re-pinning the sha is forbidden by PROOF-01 ("re-pinned values ... never a close"). Also keep the payload's `returns` and `curve` byte-identical: that IS the evidence that PR (1) moves no displayed figure.

### Pitfall 5: the glance's hooks and states
`AllocationDashboardV2` builds `factsheetPayload` above the early return and passes `null` while rebuilding. The glance must treat `null` as `—` with the shipped sr-only pointer (`No live figures yet. See the note below.`) only under the shipped `noteBelow` rule. `windowView` re-runs `deriveSeriesBundle`, which contains `bootstrapCI(basis.returns, 2000, 5, 42, ...)` (build-payload.ts, inside `deriveSeriesBundle`): memoise the glance figures once per payload; the cost is not measured `[ASSUMED]`.

### Pitfall 6: year anchor corner
`compute.ts` anchors YTD on `lastIso = dates[n - 1]` of the RETURN series; 289's `returnYtd` anchors on the curve's last day (`asOfDay`). They differ only when the final curve day emitted no return row (skipped/non-finite) across a year boundary. The compose must anchor on the last emitted return row (CONTEXT), matching the factsheet.

### Pitfall 7: `figureRecord.crypto` flips for an all-MT5 book
`figureRecord` sets `crypto: input.periodsPerYear === 365`. For the allocator payload the builder passes no `recordObservations`, so `recordClears` takes the span rule (`>= MIN_ANNUALIZATION_DAYS`) for both classes (`!record.crypto && record.observations != null` is false) and `decidedByObservations` is false: gate and withheld copy are identical today. `[VERIFIED: src/lib/figure-gate.ts:204,217-225,357-359]`. If a plan adds `recordObservations` to the builder, a pure-MT5 book switches to the 60-observation rule and its copy changes: do not.

### Pitfall 8: the annualisation census
`src/__tests__/annualization-census.test.ts` lists `book-figures.ts` as an `engine` with `must_use: ["PERIODS_PER_YEAR_CRYPTO"]`. `book-figures.ts` keeps `liveBookFigures` for Scenario, so its reference stays. A new helper that only calls `blendPeriodsPerYear` carries no census token and needs no entry; a literal `365`/`252` default in new code would.

## Code Examples

### Carino linking with an independent oracle (test shape)
```python
# Source: scratch prototype verified this session (2 days: all-key-a day r=0.10, all-key-b day r=0.05)
# Hand literal: R = 1.1*1.05 - 1 = 0.155 ; C_a = 0.10251937963701728 ; C_b = 0.05248062036298275
def test_two_day_hand_literal():
    payload = compose(...)   # fixture producing returns [0.10, 0.05] with key a then key b carrying all weight
    got = {e["api_key_id"]: e["contribution_ytd"] for e in payload["key_contributions"]}
    assert got["a"] == pytest.approx(0.10251937963701728, rel=1e-12)
    assert got["b"] == pytest.approx(0.05248062036298275, rel=1e-12)

def test_sum_equals_compounded_stored_returns():     # independent: reads payload["returns"], never the linking code
    r = [row["r"] for row in payload["returns"] if row["date"] >= "2026-01-01"]
    R = math.prod(1 + x for x in r) - 1
    assert math.fsum(e["contribution_ytd"] for e in payload["key_contributions"]) == pytest.approx(R, rel=1e-9, abs=1e-12)
```
A second, level-based oracle exists in the repo already: `test_allocator_equity_returns.py::_identity_returns` recomputes each day's book return from replayed levels and flows (`numer += equity_day - _flow(...)`, `denom += equity_prev`); per-key daily contributions are `(E_day - F_day - E_prev)/Σ E_prev`, independent of `r`.

### The leg-clock helper (one rule, one place)
```ts
// Source: closed-sets.ts assetClassForExchange / blendPeriodsPerYear (read at HEAD)
export function bookAssetClass(
  legKeyIds: readonly string[] | null | undefined,
  exchangeById: Readonly<Record<string, string | undefined>>,
): "crypto" | "traditional" {
  if (!legKeyIds || legKeyIds.length === 0) return "crypto";     // unknown roster: never the flattering clock (RANK-06)
  const legs = legKeyIds.map((id) => ({ asset_class: assetClassForExchange(exchangeById[id]) }));
  return blendPeriodsPerYear(legs) === annualizationPeriods("traditional") ? "traditional" : "crypto";
}
```
`buildAllocatorPortfolioFactsheetPayload` gains an optional `assetClass` meta (absent -> the helper's empty-roster answer, so the ~24 existing call sites compile and keep today's 365), and `AlphaBetaDecomposition` reads the same value from its widget `data` instead of the module constant.

### Glance/factsheet parity test (RED by pointing the glance back)
```tsx
// Pattern: FactsheetView.kpistrip.test.tsx builds the allocator payload; GlancePanel.test.tsx asserts testids
// glance-ytd / glance-sharpe / glance-maxdd. Use a payload where the two engines DISAGREE on purpose:
const props = { equityDailyReturns, liveBaselineMetrics: { ...baseline, ytdTwr: 0.1146 } /* the old blend */ };
render(<AllocationDashboardV2 {...props} />);
expect(screen.getByTestId("glance-ytd")).toHaveTextContent(formatSignedPercent(factsheet.strategyMetrics.ytd, 1));
// PROOF-01 neuter: make GlancePanel read liveBaselineMetrics again -> first RED arm names glance-ytd.
```

## State of the Art

| Old Approach | Current Approach | When Changed | Impact |
|--------------|------------------|--------------|--------|
| Glance: TypeScript blend over per-key dailies weighted by current holdings (`liveBaselineMetricsFromPerKeyDailies`), its `ytdTwr` is `liveCM.twr` (a whole-record figure under a `YTD TWR` label) | Glance reads the one `FactsheetPayload` | this phase | The mislabel closes; Deribit-heavy books stop reading weight 0. |
| Book clock a literal `"crypto"` (`ALLOCATOR_PORTFOLIO_ASSET_CLASS`) | Derived from the leg roster | this phase | Pure-MT5 books move from √365 to √252 (a factor `sqrt(365/252) = 1.2036` on Sharpe/vol). |
| Factsheet stamp `meta.computedAt ?? new Date().toISOString()` fed by `analytics?.computed_at` (portfolio analytics, null for real allocators) | `derivedCurveComputedAt` or `NEVER_COMPUTED_STAMP` | this phase | Stamp stops reading the load time. |

**Deprecated/outdated:** `BOOK_FIGURES_SERIES_CAPTION` text leaves the page in the glance; `GlancePanel.scenario-parity.test.tsx` (the 198 SC-2 byte match with Scenario's strip) is superseded by founder ruling G3 and goes RED by design, then is replaced by the glance-factsheet parity test. The constant and `liveBookFigures` stay for Scenario (`ScenarioComposer.tsx` calls `liveBookFigures(payload.liveBaselineMetrics)` and `liveBaselineToComputedMetrics(payload.liveBaselineMetrics)`).

## Answers to the planning questions (verified at HEAD `11bc0233e` plus origin/main `c5be5b98e` file diff)

### Q1. The compose identity
- **Where:** `payload.returns` is `book_returns.rows` from `portfolio_returns(per_key_equity, anchored_returns, departed_keys=departed_present, dropped_days_by_key=dropped_days)` (`compose_allocator_equity`, the block that ends `returns_rows = book_returns.rows`). Nothing in `job_worker.py` rewrites `payload["returns"]` after the compose (grep: no assignment). The `blend_concurrent_returns` segment loop feeds flags only, on static weights; it is not the source of `returns`.
- **The formula in the loop:** `numer += equity_prev * ret; denom += equity_prev; ... value = numer / denom`. Quoted from the loop: `if poison or not math.isfinite(denom) or not math.isfinite(numer): nonfinite += 1; continue`, `if excluded and denom == 0.0: continue`, `if not (denom > 0.0): skipped += 1; continue`, `rows.append({"date": day, "r": value})`. `[VERIFIED: analytics-service/services/allocator_equity_compose.py, portfolio_returns]`
- **Exact at HEAD:** `w_k = equity_prev_k / denom` over the same surviving key set, so `Σ_k w_k·r_k = r_t` per emitted row by construction. Carried keys contribute `r = 0` but stay in `denom`; a joining key has no prior level (no term); an undefined-return key is out of both sums; skipped, non-finite and all-excluded days emit no row, hence no linking term. `[VERIFIED: probe over 165 compose calls / 2,366 stored days: max per-day gap 3.5e-18; emitted-day set equals contribution-day set on every call]`
- **Units:** `portfolio_returns` sees units (`k`, `k#holeN`), not keys. Fold with `parent.get(unit, unit)` (as `key_terminals` does). A departed key's unit is clipped at its end day; `fell_back` candidates are not in `per_key_equity`, so they contribute nothing and are not on the roster.
- **Window:** YTD = emitted rows with `date >= f"{last_row_year}-01-01"`, matching `compute.ts` (`ytdCutoff` = Dec 31 of the last return day's year; `new Date(dates[i]) > cutoff`) and `extractTrustworthyDerivedSeries` (strictly ascending, finite).

### Q2. Carino
Formula and limits in Pattern 2 and Pitfall 3. Attribution of the formula to Carino (J. Performance Measurement, Summer 1999) is `[ASSUMED]` from a web search that confirmed the method and its all-returns-above--100% requirement but not the exact `ln(1+R)/R` expression; the sum identity is proven algebraically above and verified numerically, which is what the tests rely on. Independent oracles: (a) Σ C = Π(1+r) − 1 from stored `returns` (never calling the linking code); (b) a one-key book equals its own YTD return; (c) the hand-literal two-day case; (d) all-zero returns give 0 contributions; (e) an `r = -1` day triggers the refusal arm.

### Q3. TS factsheet engine and the glance
- `compute.ts`: `ytd: windowReturn(ytdCutoff)` where `const ytdCutoff = new Date(\`${lastYear}-01-01T00:00:00Z\`); ytdCutoff.setUTCDate(0);` and `returnFrom` compounds `if (new Date(dates[i]) > cutoff) c *= 1 + rets[i];`. `windowReturn` returns `null` unless `recordCoversWindow(dates, cutoff)` (series must start by the first session after the cutoff): a series starting mid-year has no YTD (UI-SPEC C11/OI-17). `[VERIFIED: src/lib/factsheet/compute.ts:346-358,383]`
- `windowView(view, startIdx, endIdx)` withholds below 2 observations (`short-slice`) and when `view.periodsPerYear == null`; the slice is re-derived with `deriveSeriesBundle` (no persisted overlay). `[VERIFIED: basis-context.tsx:659-695]`
- Glance wiring at HEAD: `AllocationDashboardV2` passes `liveBaselineMetrics={props.liveBaselineMetrics}` to `GlancePanel`, which calls `liveBookFigures` and formats with `formatPercent` (2dp) and `valueColorClass`/`isImpossibleDrawdown` from `KpiStrip`; `queries.ts` builds the baseline with `liveBaselineMetricsFromPerKeyDailies(contributingHoldings, contributingPerKeyReturns, tinyBaseDaysByKeyId, Object.fromEntries(apiKeys.map((k) => [k.id, k.exchange])))`.
- **Readers of `liveBaselineMetrics*` that remain after 293** (non-test): `queries.ts` (producer), `ScenarioComposer.tsx` (`liveBaselineToComputedMetrics(payload.liveBaselineMetrics)`, `liveBookFigures(payload.liveBaselineMetrics)`), `scenario-compare.ts`/`scenario-adapter.ts`/`drawdown.ts` (comments and the Scenario path). So `liveBaselineMetricsFromPerKeyDailies`, `liveBookFigures` and `BOOK_FIGURES_SERIES_CAPTION`'s module stay; only the glance's import of the caption and figures goes. `LIVE_BASELINE_PERIODS_PER_YEAR` is `= PERIODS_PER_YEAR_CRYPTO` (an alias of 365, not a literal; UI-SPEC C9 wording "literal 365" is imprecise) and is read only by `liveBookFigures`, i.e. Scenario; it stays. A pre-existing inconsistency, out of scope and to be flagged: Scenario's gate record is crypto/365 while its engine uses `blendPeriodsPerYear` (252 for pure MT5).
- Tests to supersede/rework: `GlancePanel.scenario-parity.test.tsx` (RED by design), `GlancePanel.test.tsx` (caption pin at the `BOOK_FIGURES_SERIES_CAPTION` assertions, baseline-fed cases), `AllocationDashboardV2.rebuilding.test.tsx`, `MissingDataMessage.test.tsx`, `HoldingsTabPanel.positions-header.test.tsx`, `src/__tests__/copy-census.test.ts` (names `GlancePanel.tsx`), `degrade-warnings.test.tsx`.

### Q4. Leg roster, venue map, clock
- **Gap:** the stored payload names no all-contributors list (`key_terminals` = last-day holders; `unpriced_native_keys`, `no_capital_exited_keys`, `failing_key_exits`, `key_omissions` are partial; `inputs.n_keys` is a count). `contributingApiKeyIds` on the dashboard payload is eligible keys with per-key series, not the composed roster. So the backend PR must persist the roster. Recommended: a separate additive top-level sorted list of owner key ids that had a prior-level term on at least one emitted day (name is the planner's; this research calls it `return_legs`), written on every payload (`[]` with no series). Separate from `key_contributions` because a key can be on the roster with no YTD day.
- **Venue join is sound:** `getUserApiKeys` selects every key of the user (`.eq("user_id", userId)`, no active filter) so soft-disconnected and revoked keys are present; 294's design keeps the `exchange` column on a tombstone ("Identity columns (`venue_account_id`, ..., `exchange`) are KEPT", 294-CONTEXT). A roster id with no `api_keys` row (a stale payload after a pre-294 hard delete) is unknown -> 365 by the helper. `key_inputs` rows also carry the same string (`"venue": venue`, with `venue = ctx.key_row["exchange"]`), so persisting venue in the roster is a possible robustness upgrade, but it needs the job to pass a venue map into the pure compose and contradicts CONTEXT's "no persisted contract" more than the id list does; not recommended.
- **Existing clock helpers:** `assetClassForExchange` (crypto set `CRYPTO_EXCHANGES = ["binance","okx","bybit","deribit","sfox"]`; other supported venues -> `"traditional"`; unsupported/absent -> `null`), `blendPeriodsPerYear(legs)` (crypto or null -> 365, else 252; empty -> 252), `annualizationPeriods`. The only literal 365 in the glance path is the alias in `book-figures.ts`; the builder's literal is `ALLOCATOR_PORTFOLIO_ASSET_CLASS = "crypto" as const` (allocator-portfolio-payload.ts:22), used at allocator-portfolio-payload.ts:140 and `AlphaBetaDecomposition.tsx:62` (`const BOOK_PERIODS_PER_YEAR = annualizationPeriods(ALLOCATOR_PORTFOLIO_ASSET_CLASS);`). AlphaBeta receives the whole dashboard payload as `data`, so the derived class must ride the payload (a new field written by `derivePhase07Fields`/`getMyAllocationDashboard`); extend `alphaBetaWidgetDataSchema` (it is `.loose()`).

### Q5. PERF-03 consumers
`payload.computedAt` is read by: `FreshnessChip` (inside `FactsheetHeader`, not mounted on Overview: `hideHeader`), the footer stamp (`hideFooter`), and `TermsPanel` `<Term label="Factsheet computed">{computed}</Term>` with `formatDay(isNeverComputedStamp(payload.computedAt) ? null : payload.computedAt)` (MandatePanels.tsx). So on Overview the two surfaces that print it are the Terms row and the S4 caption (UI-SPEC C1). Retirements: `AllocationDashboardV2` `computedAt: analytics?.computed_at ?? null` (the portfolio-analytics time, null for real allocators) -> `derivedCurveComputedAt`; and `computedAt: meta.computedAt ?? new Date().toISOString()` (allocator-portfolio-payload.ts:119) -> `meta.computedAt ?? NEVER_COMPUTED_STAMP`. `derivedCurveComputedAt` is set when the derived curve is trustworthy: `curveForSource !== null ? (derivedRow?.computed_at ?? null) : null` (queries.ts, `derivePhase07Fields`). Existing tests carrying computedAt: `allocator-portfolio-payload.test.ts`, `never-computed-date.test.tsx` (pattern for the Terms row), `FactsheetView.kpistrip.test.tsx`.

### Q6. EXPO-03
- `RiskDecomposition.tsx` weights: `const weight = s?.current_weight ?? 0;` then `totalWeight > 0 ? strategies.map((s) => s.weight / totalWeight) : strategies.map(() => 1 / strategies.length);` (the equal-weights fallback, retired by UI-SPEC C6). It renders a Recharts bar chart only; there is no weight column (UI-SPEC C4), and the only DOM the SC-4 test can read today is the adapter output.
- `book-risk-input.ts::perKeyStrategies`: weight `Math.max(0, equity.get(keyId) ?? 0)` from `holdingEquityContributionLocal` over `holdingsSummary`; keys limited to `contributingApiKeyIds` with a non-empty series. This adapter is the one place both widgets get their key set, so EXPO-03 is an adapter change plus the widget's weight table.
- **The failing-first test is available today without UI:** call `bookRiskInput(payload)` on a fixture with two keys, a terminal split 60,000 / 40,000 and holdings rows only for the first: today `strategies[1].current_weight === 0`; after the fix its capital weight is 0.4. This is RED on HEAD for the right reason and independent of the new table.
- **`key_terminals` on the TS side:** on origin/main there is no reader (`grep key_terminals|keyTerminals src` finds nothing). 289's unpushed branch adds `readKeyTerminals` and `KEY_TERMINALS_FIELD` in `src/lib/aum-breakdown.ts`, `keyTerminals?: KeyTerminal[] | null` on the payload, and the `derivePhase07Fields` wiring (`equityHistoryState === "ready" ? readKeyTerminals(derivedPayload, apiKeys) : null`). All EXPO-03 app plans therefore wait for 289's UI PR. `readKeyTerminals` returns `null` for "not known" (never `[]` or a partial list), the signal for the pre-289 pending state.
- CONTEXT vs UI-SPEC delta on the correlation key set: CONTEXT says the matrix covers the decomposition's set; UI-SPEC (written later, measured at HEAD) says with terminals present the matrix is the S2 key rows with a non-empty series (the decomposition set plus any S2 key not priced on the latest day), and with terminals absent the shipped set is unchanged (C5, OI-18). Build to the UI-SPEC; record the delta in the plan.

### Q7. 289 conflict map (289 branch vs origin/main, `git diff origin/main...phase-289-bookaum`)
| File | 289 change | 293 edit | Consequence |
|------|-----------|----------|-------------|
| `src/app/(dashboard)/allocations/components/GlancePanel.tsx` | +141: new `aum`, `derivedCurveComputedAt`, `strategyRows` props, `AumRow`, `Strategies` cell | re-source Return/Risk cells, caption, stamp, eyebrows | WAIT for 289 UI PR |
| `src/app/(dashboard)/allocations/lib/book-figures.ts` | -50: `bookEquityUsd` deleted | glance stops importing; caption const | WAIT (shared imports) |
| `src/app/(dashboard)/allocations/AllocationDashboardV2.tsx` | +/-182: destructures `derivedCurveComputedAt`, `keyTerminals`; passes `totalYtdTwr={allKeysStale ? null : liveBookFigures(props.liveBaselineMetrics).ytdTwr}` to `AumByStrategyTable` | repoint `totalYtdTwr` to the glance YTD; pass `computedAt`/`assetClass`; new glance props | WAIT |
| `src/lib/queries.ts` | +496: `keyTerminals`, `keyOmissions`, `noCapitalExitedKeys`, `keyFeedsByApiKeyId` in `derivePhase07Fields` and both return literals | add `keyContributions`, roster/`bookAssetClass`, in the same function | WAIT (textual overlap) |
| `src/lib/degrade-warnings.ts` | +207 | three new registry ids | WAIT |
| `src/lib/aum-breakdown.ts` (new), `AumByStrategyTable.tsx` (new) | new | EXPO-03 reads `keyTerminals`; S2 contribution column | WAIT |
| `GlancePanel.test.tsx`, `GlancePanel.scenario-parity.test.tsx`, `book-figures.test.ts`, `queries*.test.ts`, `degrade-warnings.test.tsx` | edited | edited | WAIT |
| `analytics-service/services/allocator_equity_compose.py` | none on the branch (289 backend already on main via #1555) | contributions + roster | **no conflict, can start now** |
| `risk/RiskDecomposition.tsx`, `risk/CorrelationMatrix.tsx`, `widgets/lib/book-risk-input.ts`, `allocator-portfolio-payload.ts`, `AlphaBetaDecomposition.tsx`, `closed-sets.ts` | untouched | edited | no textual conflict, but EXPO-03 needs 289's `keyTerminals` |

origin/main has moved since 293's base (`7e5dfabe8` -> `c5be5b98e`, Phase 292 PR-A): measured diff touches `positions.py`, `allocator_positions.py`, `HoldingsTable`, `OpenPositionsTable`; none of 293's files. Rebase before execution. **Can land before 289's UI PR:** the Python plan and library-only additions in new files (helper, readers, `book-glance.ts`, literal pin). Everything else waits. The 289 UI plans 12 and 13 were still being fixed at the time of research (branch tip `b4d2760c0`), so re-diff at plan time.

### Q8. P-12 classification and slicing
| Change | Moves a displayed MT5 figure? | Held? |
|--------|------------------------------|-------|
| Python: contributions + roster, `returns`/`curve` byte-identical | no (additive; capture contract reads `equity_curve` as `"row_shape": "whole_row"`, so an extra key is inert to the 155.2 harness `[ASSUMED: the harness was not run]`) | not held (CONTEXT recommendation; the 294 PR-1 ruling is the precedent) |
| Glance on the factsheet payload (PERF-01) | yes: YTD/Sharpe/Max DD of MM2/MM3/FX-AI_V on the Overview change source and precision | HELD |
| Leg clock (PERF-02) | yes for a pure-MT5 book: Sharpe/vol/Sortino/ann. alpha scale by `sqrt(365/252)`; `figureRecord.crypto` flips (gate unchanged, Pitfall 7) | HELD |
| Stamp (PERF-03) | yes: named by P-12 | HELD |
| Risk weights (EXPO-03) | yes: decomposition weights of any book with an MT5 key | HELD |
| S2 Contribution YTD | new displayed figure per key including MT5 | HELD (CONTEXT) |
Freeze rule read at source (ROADMAP v1.22 freeze text, quoted): "a change that moves MT5 numbers for MM2, MM3 or FX-AI_V merges before plan 12's recapture or after plan 14, never in between, because a merge in between voids plan 13's `computed_at` binding." Plan 13 tolerates a later `computed_at` ("the page must show the same computed_at (or a later one, which is then recorded)"), and the nightly compose already advances it, which supports not holding PR (1). Recommended PR slicing: **PR-A** Python (not held, merge on green, deploy first so the nightly starts writing the fields); **PR-B** TS libs + builder (`assetClass`, stamp) + payload wiring + glance + `totalYtdTwr` repoint (held; after 289 UI PR); **PR-C** EXPO-03 (held; after 289 UI PR; separate so a risk-weights rollback does not take the glance with it); **PR-D** S2 column (held; after 289 UI PR). Each held PR opens with CI green and states its hold. Question for the 155.2 owner: `mt5-parity-surfaces.test.ts` names the surface `allocations_live_baseline` as `liveBaselineMetricsFromPerKeyDailies + liveBookFigures`; after PR-B that is the Scenario live strip, not the Overview glance, so the harness needs a surface for the new glance source.

### Q9. Test infrastructure
- **pytest:** `analytics-service/pytest.ini` (`testpaths = tests`, `pythonpath = .`, `asyncio_mode = auto`); run only from `analytics-service/` (`cd analytics-service && python3 -m pytest tests/<file>.py -q`). Baseline measured: `tests/test_allocator_equity_returns.py` 8 passed in 13 s. Compose fixtures call `compose_allocator_equity(returns_by_key, flows_by_key, anchors_by_key, ...)` directly with `pd.Series` indexed by ISO-day strings. Never `importlib.reload` in tests.
- **mypy:** CI step `mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py` (ci.yml "Type gate"); `services/allocator_equity_compose.py` is clean at HEAD (`Success: no issues found in 1 source file`).
- **vitest:** `npm run test` -> `vitest run`; per file `npx vitest run "<path>"`. `node_modules` is ABSENT in the 293 worktree (the main checkout has it): `npm ci` first. Component tests mock `server-only` when they import `@/lib/queries`. Copy and registry gates that new strings must pass: `src/__tests__/copy-census.test.ts`, `src/__tests__/degrade-warning-scan.test.ts`.
- **PROOF-01 record convention** (from 290-01-SUMMARY, quoted): "Method for every record: `cp` the file to a byte backup under the scratchpad (outside the repo), apply the edit, run the command, take the first RED lines, `cp` the backup back, `cmp` (silent means byte-identical), run again. No neuter is in any commit." Each record lists: neuter edit, command, `RED rc=1`, first RED line, `cmp restore: identical`, GREEN summary.

## Validation Architecture

### Test Framework
| Property | Value |
|----------|-------|
| Framework | pytest 9.0.2 (analytics-service); vitest (`npm run test`) with jsdom component tests; mypy 1.x `--strict` |
| Config file | `analytics-service/pytest.ini`, `analytics-service/pyproject.toml` (`[tool.mypy]`), `vitest.config.ts` |
| Quick run command | `cd analytics-service && python3 -m pytest tests/test_allocator_equity_contributions.py -q` ; `npx vitest run "src/lib/book-asset-class.test.ts"` |
| Full suite command | `cd analytics-service && python3 -m pytest -q` ; `npm run test` ; `npm run typecheck` ; mypy command above |

### Phase Requirements -> Test Map
| Req ID | Behavior | Test Type | Automated Command | File Exists? |
|--------|----------|-----------|-------------------|-------------|
| PERF-01 | Σ stored contributions = Π(1+r) − 1 over YTD of stored returns (relative 1e-9); one-key = own YTD; two-day hand literal; zero/ref arms; `r <= -1` refusal; units folded; carried/joined/undefined/skipped arms; `returns`/`curve` unchanged | unit | `cd analytics-service && python3 -m pytest tests/test_allocator_equity_contributions.py -q` | no, Wave 0 |
| PERF-01 | existing payload pin still green with new fields stripped | unit | `cd analytics-service && python3 -m pytest tests/test_allocator_equity_writer_basis.py tests/test_allocator_equity_returns.py tests/test_allocator_equity_terminals.py -q` | yes (edit strip list) |
| PERF-01 | glance strings equal the factsheet cells from one payload; glance wrong-engine RED; rebuilding/warm-up/stale/under-gate/mid-year states | component | `npx vitest run "src/app/(dashboard)/allocations/components/GlancePanel.factsheet-parity.test.tsx"` | no, Wave 0 |
| PERF-01 | `bookGlanceFigures` pure derivation (trailing-year window, NaN -> null, short slice) | unit | `npx vitest run "src/app/(dashboard)/allocations/lib/book-glance.test.ts"` | no, Wave 0 |
| PERF-02 | helper arms: pure MT5 -> traditional/252, MT5 + crypto -> crypto/365, MT5 + unknown id -> 365, empty/absent roster -> 365; builder and AlphaBeta read the same value; payload `periodsPerYear`/`figureRecord.crypto` | unit | `npx vitest run src/lib/book-asset-class.test.ts src/lib/factsheet/allocator-portfolio-payload.test.ts "src/app/(dashboard)/allocations/widgets/attribution/AlphaBetaDecomposition.book-btc.test.tsx"` | partly (new + extend) |
| PERF-02 | roster: every owner with a prior-level term on an emitted day, departed and hole-segmented included | unit | `cd analytics-service && python3 -m pytest tests/test_allocator_equity_contributions.py -k roster -q` | no, Wave 0 |
| PERF-03 | builder returns `NEVER_COMPUTED_STAMP` with no time (fake clock set to a known day: nothing prints it); Terms row and caption print `derivedCurveComputedAt`, omit the sentence when absent | unit + component | `npx vitest run src/lib/factsheet/allocator-portfolio-payload.test.ts "src/app/(dashboard)/allocations/AllocationDashboardV2.freshness.test.tsx"` | no, Wave 0 |
| EXPO-03 | `bookRiskInput` weights = terminal share; key with capital and no holdings rows gets its share (RED on HEAD: weight 0); pre-289 payload -> pending, never holdings/equal weights; weight table rows; correlation key set arms | unit + component | `npx vitest run "src/app/(dashboard)/allocations/widgets/lib/book-risk-input.test.ts" "src/app/(dashboard)/allocations/widgets/risk/RiskDecomposition.weights.test.tsx"` | extend + new |
| EXPO-03 | S2 Contribution YTD column states (absent field -> not rendered; empty -> dash; Total = glance) | component | `npx vitest run "src/app/(dashboard)/allocations/components/AumByStrategyTable.contribution.test.tsx"` | no, after 289 |
| all | Python field names pinned to TS constants | unit | `npx vitest run src/__tests__/book-performance-literal-pin.test.ts` | no, Wave 0 |
| all | mypy strict, copy census, registry scan, annualisation census | gate | mypy command; `npx vitest run src/__tests__/copy-census.test.ts src/__tests__/degrade-warning-scan.test.ts src/__tests__/annualization-census.test.ts` | yes |

### Sampling Rate
- **Per task commit:** the new file's quick command plus the directly neighbouring existing test file.
- **Per wave merge:** the Python wave runs the five compose test files listed above plus mypy; the TS waves run `npm run typecheck` and the allocations folder (`npx vitest run "src/app/(dashboard)/allocations" src/lib/factsheet`).
- **Phase gate:** full pytest, full vitest, typecheck, lint, mypy green, with each PROOF-01 record in its plan SUMMARY.

### Wave 0 Gaps
- [ ] `analytics-service/tests/test_allocator_equity_contributions.py` - covers PERF-01 backend and the roster.
- [ ] `src/lib/book-asset-class.test.ts`, `src/app/(dashboard)/allocations/lib/book-glance.test.ts`, `GlancePanel.factsheet-parity.test.tsx`, `AllocationDashboardV2.freshness.test.tsx`, `RiskDecomposition.weights.test.tsx`, `book-performance-literal-pin.test.ts`.
- [ ] `npm ci` in the 293 worktree (no `node_modules`); a TS plan cannot run any vitest command before it.
- [ ] Planned neuters for PROOF-01 (each RED with its named arm first, `cp` back, `cmp`, GREEN): (1) linking coefficient `k_t/K` replaced by 1 -> the sum oracle; (2) contributions that ignore the undefined-day exclusion -> the dropped-day arm; (3) unit fold removed -> the hole arm; (4) glance pointed back at `liveBaselineMetrics` -> `glance-ytd`; (5) helper forced to crypto -> the pure-MT5 arm, and forced to traditional -> the mixed arm and the empty-roster arm; (6) `?? new Date().toISOString()` restored -> the stamp arm; (7) holdings weights restored -> the capital-weight arm.

## Security Domain

`security_enforcement` is absent in `.planning/config.json`, so it is enabled.

### Applicable ASVS Categories
| ASVS Category | Applies | Standard Control |
|---------------|---------|-----------------|
| V2 Authentication | no | no new route or session surface |
| V3 Session Management | no | — |
| V4 Access Control | yes (unchanged) | the payload is the owner's own `allocator_equity_derived` row under existing RLS; no new table or endpoint; the roster and contributions carry key ids only |
| V5 Input Validation | yes | worker-written JSONB is untrusted at the TS readers: finite numbers, strict `YYYY-MM-DD`, whole-list-or-null, no id echoed in errors (pattern T-186-18/19/20) |
| V6 Cryptography | no | — |
| V7 Error handling / logging | yes | counts only in logs and Sentry: no amount, key id or day (T-115-05); the new refusal arm logs a count |

### Known Threat Patterns for this stack
| Pattern | STRIDE | Standard Mitigation |
|---------|--------|---------------------|
| Malformed stored contribution (NaN, string) reaches a formatter | Tampering | reader drops the list to "absent", the cell prints `—` (UI-SPEC "error" row), never `0.0 pts` |
| Roster id not owned by the viewer silently dropped to flip the clock | Spoofing / Integrity | unknown ids count as crypto (365); never filtered out |
| Amounts or ids in logs | Information disclosure | counts-only warning in the compose |

## Environment Availability

| Dependency | Required By | Available | Version | Fallback |
|------------|------------|-----------|---------|----------|
| Python + pytest + pandas | Python plan | yes | 3.14.3 / 9.0.2 / 3.0.1 (CI mypy target 3.12) | — |
| mypy | Python plan | yes | installed locally (`mypy --strict` on the compose file passes) | — |
| Node + npm | TS plans | Node yes (v24.24.0) | — | `npm ci` required: the 293 worktree has no `node_modules` |
| Supabase local stack / Docker | none (no migration, no SQL gate) | not needed | — | — |
| PROD read access | none this session (CONTEXT already holds the measurements) | not used | — | — |

**Missing dependencies with no fallback:** none. **Missing with fallback:** `node_modules` (run `npm ci`).

## Assumptions Log

| # | Claim | Section | Risk if Wrong |
|---|-------|---------|---------------|
| A1 | The Carino coefficients are exactly `k = ln(1+x)/x` per period and `K = ln(1+R)/R` as published by Carino (1999); only the method and its `> -100%` requirement were confirmed by search, the sum identity is proven here | Q2 | Low: the tests rely on the proven sum identity, not on the attribution |
| A2 | The analytic-limit threshold 1e-12 (`1 - x/2 + x*x/3`) is adequate | Pitfall 3 | Low: probe showed relative error 1e-14 at and around zero |
| A3 | `windowView`'s cost on every render is small enough once memoised | Pitfall 5 | Medium: a slow glance; measure in the plan |
| A4 | A new top-level key in `allocator_equity_derived.payload` is inert to the 155.2 capture/recapture harness (`row_shape: whole_row`) and does not void plan 13's `computed_at` binding | Q8 | Medium: if wrong PR-A is also held; ask the 155.2 owner before merge |
| A5 | CONTEXT's "legs = every key that contributes any day, departed included" means a prior-level term on at least one emitted day (this research's roster definition) | Q4 | Medium: a narrower definition (keys with a non-zero return) would flip fewer books |
| A6 | Every roster key has an `api_keys` row with its `exchange` (live, disconnected, 294 tombstone); an id without one reads crypto | Q4 | Low-medium: a stale pre-294 deleted key only makes the book more conservative (365) |
| A7 | CONTEXT assumptions that stay unconfirmed and are inherited unchanged: window anchor on the series' last day; Carino; departed-key caption copy; legs include departed history; BTC-denominated MT5 stays 252 (founder question); Scenario strip on its own engine; the decomposition not-available line; correlation key set reading | User Constraints | per CONTEXT |
| A8 | UI-SPEC assumptions OI-1..OI-18 (notably OI-9 column absent on legacy payloads, OI-11 stale values print, OI-17 YTD `—` for a series starting mid-year, which blanks the Contribution column for a new allocation until its first full calendar year) | UI-SPEC | per UI-SPEC |

## Open Questions (RESOLVED)

Resolved at planning, 2026-12-21. Each item names the plan or assumption that settles it; items marked "founder to confirm" are planner defaults carried to the phase hand-back.

1. **Roster field name and exact definition.** RESOLVED: plan 293-01 (field `return_legs`, a sorted list of owner key ids with a prior-level term on at least one emitted day, `[]` with no series; assumption A5, founder to confirm) and plan 293-03 (pinned by `book-performance-literal-pin.test.ts`).
   - Known: no stored list names all contributors; terminals, exit lists and `n_keys` do not.
   - Unclear: whether the founder wants the roster to include a key that only ever contributed carried days.
   - Recommendation: separate sorted id list, "any prior-level term on an emitted day", `[]` with no series; planner fixes the name and adds it to the literal pin.
2. **`r <= -1` / `R <= -1` mapping.** RESOLVED: plan 293-01 (`_link_ytd_contributions` refuses, the compose stores `key_contributions: []` and logs a count only; plans 293-03 and 293-09 read `[]` as dashes). Carino kept per CONTEXT (founder to confirm). Recommendation: `key_contributions: []` + counts-only warning; UI shows the empty-list row. If the founder prefers a method with no domain limit, the Frongello-style alternative above needs no refusal arm, but it changes per-key shares and the CONTEXT assumption.
3. **Does PR-A need 155.2 owner sign-off?** RESOLVED (assumption A4, founder to confirm): plan 293-01 recommends PR-A not held under P-12; the question goes to the 155.2 owner in the hand-back. The founder is expected to sit 155.2 around 2026-12-21/22, and the freeze starts at plan 12's recapture. If PR-A would deploy during the window the safe reading of "not held" is: ask once; if it lands before the recapture the question is moot.
4. **Harness surface for the new glance** (`mt5-parity-surfaces.test.ts` `allocations_live_baseline`): after PR-B it no longer describes the Overview glance. Route to the 155.2 owner; not a 293 change. RESOLVED: routed to the 155.2 owner in the hand-back; plan 293-05 keeps `mt5-parity-surfaces.test.ts` green and records the question in its flagged assumptions.
5. **Scenario strip's crypto-clock gate record** (`LIVE_BASELINE_PERIODS_PER_YEAR`) vs its 252 engine for pure MT5: pre-existing, Scenario is deferred; record, do not fix. RESOLVED: recorded, not fixed (plan 293-04 flagged assumptions; the Scenario strip stays on its own engine per CONTEXT "One series", founder to confirm).
6. **Time ordering of PR-A and the nightly:** pure-MT5 books keep 365 until a compose has run on a build with PR-A and the app PR is merged; the 252 arm is not visible earlier. State it in the hand-back. RESOLVED: plan 293-04 flagged assumptions and the phase hand-back state it; wave order puts PR-A (plans 01-03) first.

## Sources

### Primary (HIGH confidence, files read this session at HEAD)
- `analytics-service/services/allocator_equity_compose.py` (`portfolio_returns`, `compose_allocator_equity`, payload block)
- `analytics-service/services/job_worker.py` (compose call site, `key_inputs` writer venue, departed-key inputs)
- `src/lib/factsheet/{compute,build-payload,allocator-portfolio-payload,never-computed-stamp}.ts`, `src/app/factsheet/[id]/v2/{basis-context,MandatePanels}.tsx`
- `src/lib/{closed-sets,figure-conventions,figure-gate,queries}.ts`, `src/app/(dashboard)/allocations/{AllocationDashboardV2,RiskTabPanel}.tsx`, `components/GlancePanel.tsx`, `lib/book-figures.ts`, `widgets/{lib/book-risk-input.ts,risk/RiskDecomposition.tsx,risk/CorrelationMatrix.tsx,attribution/AlphaBetaDecomposition.tsx}`
- `git diff origin/main...phase-289-bookaum` (289's unpushed branch), `294-CONTEXT.md` (tombstone keeps `exchange`), ROADMAP v1.22 freeze text, `155.2-13-PLAN.md`, `docs/runbooks/mt5-parity/capture-contract.json`, `290-01-SUMMARY.md` (PROOF-01 record format)
- Scratch probes (outside the repo): `portfolio_returns` wrapper plugin over nine compose test files; Carino/Frongello prototype with 2,000 random trials and extremes.

### Secondary (MEDIUM)
- [pybrinson linking guide](https://gghez.github.io/pybrinson/guides/linking/) - Carino requires every period return > -100%; Frongello and GRAP tolerate deep negatives.

### Tertiary (LOW)
- Web search for the Carino 1999 formula (method confirmed, exact coefficient expression not confirmed; see A1).

## Metadata

**Confidence breakdown:**
- Standard stack: HIGH - no new packages, all modules read.
- Architecture: HIGH for the compose identity (probe-verified) and TS wiring; MEDIUM for 289-dependent plans (289 is unpushed and still moving).
- Pitfalls: HIGH - each measured at HEAD or by probe.

**Research date:** 2026-12-21
**Valid until:** 2026-12-28 for the 289 conflict map (re-diff at plan time); 30 days for the compose and factsheet findings.
