# Phase 289: BOOKAUM - Research

**Researched:** 2026-12-20
**Domain:** Python compose and key-mode derive epilogue (analytics-service), MT5 holdings poll, then TypeScript readers (My allocation, Profile Exchanges)
**Confidence:** HIGH on the backend half (every claim read in code this session, plus a 399-compose probe); MEDIUM on the UI half (scoped by grep and reading, not run)
**Worktree / HEAD:** `/Users/helios-mammut/claude-projects/quantalyze-289`, branch `phase-289-bookaum`, base `56818b174`

<user_constraints>
## User Constraints (from CONTEXT.md)

### Locked Decisions
- P-3, P-12 (widened 2026-12-20, "All MT5-moving changes wait"), P-13 (OKX, Bybit and MT5 only; a Deribit or Binance key already in a book is still counted under P-3 and is not made worse) and P-7 in `.planning/REQUIREMENTS.md` bind this phase.
- The ROADMAP's Phase 289 section, including its "155.2 freeze" note and its "Founder ruling 2026-12-20 (287 FINDINGS Q1)" note, binds this phase.
- `287-FINDINGS.md` FIND-01, -02, -03, -04, -05 (key-list date half), -08, -09 and -13 are routed here.
- The 288 UI-SPEC (founder approval 2026-12-20, "Design approved") is the UI contract. Its Corrections R1, R2, R3, R6 and R7, S1, S2, S3, S9 and Superseded rows G1, G2, G4 and G5 are the parts 289 builds.
- Two PRs, backend first, then UI. The compose change ships before the TypeScript reader because the payload fields are additive. Reversibility: costly.
- The backend PR must move no displayed figure. Any change that would alter a stored anchor, a curve value or an existing payload field is out of the backend PR; if research finds one is needed, it is booked into the UI PR (held) or reported.
- The UI PR moves MT5 figures and is held under P-12 until 155.2 passes. It is opened, kept green, and not merged.
- The compose payload gains a per-key list of terminals: for each key that holds a level on the curve's last day, its USD level on that day, its priced-through date and its AUM basis. The sum of the terminals equals the curve's last `equity_usd` (within float rounding of a sum), asserted inside the compose before the payload is returned.
- A key absent from the curve's last day is not a terminal: a key left out by name (`unpriced_native_keys`, `no_capital_exited_keys`, `failing_key_exits`, a null-anchor reason) keeps its existing named list.
- No UI sums `key_inputs` rows (288 R1).
- Two dates per terminal (corrected 2026-12-20, OI-3): (1) Priced through, exactly 288 S2: "The last day the strategy has a value in the composed series." (2) The reading day: the day of the venue reading the terminal's level rests on.
- Each terminal carries a basis token: account equity (balance plus unrealised PnL, the venue field used as it is) or wallet-only, with the day of the reading it rests on. Copy is fixed by 288 S2 and S9.
- The Bybit anchor is not changed here (Phase 301 owns it). 289 only names the basis the anchor already has.
- Per-venue rule names each venue's equity field (MT5 `equity`, OKX `totalEq`, Bybit `totalEquity`). Two oracle tests (BAUM-02): a leveraged perp whose notional is far above equity leaves AUM equal to equity; unrealised PnL is never counted twice.
- MT5 credit (founder ruling 2026-12-20, "Yes, store it (Recommended)"): the holdings poll stores `account_info` credit in the MT5 row's raw payload for every MT5 key. No reader uses it, it feeds no figure.
- Decided autonomously: a terminal-sum disagreement raises a named structural error carrying counts only (no USD); field names are the planner's choice, snake_case, written once in the plan; oracle tests are analytics-service pytest through the pure compose and venue parse functions, never a live venue call; PROOF-01 = byte backup, neuter, RED with the named arm, `cp` back, `cmp`, GREEN, recorded verbatim in the plan SUMMARY.

### Claude's Discretion
- How the UI PR is broken into plans (S1+S2, S3, S9, re-pointed rows), as long as each plan builds to the 288 spec's text and its states.

### Deferred Ideas (OUT OF SCOPE)
- FIND-14, the OKX funding account and the Bybit FUND wallet read into stored data (not in the goal or success criteria; whether a funding balance counts as AUM is a founder ruling P-3 does not make).
- Using MT5 credit in AUM (MT5-moving, after 155.2, only on a founder ruling, F-9).
- The Bybit anchor's wallet-only live arm and the `uta_wallet_mismatch` refusal: Phase 301.
</user_constraints>

<phase_requirements>
## Phase Requirements

| ID | Description | Research Support |
|----|-------------|------------------|
| BAUM-01 | One AUM figure equal to the curve's last point | Sec 1 (terminals by construction), Sec 7 (S1 reader) |
| BAUM-02 | Per-venue P-3; leveraged-perp and no-double-count oracles | Sec 3 (venue x path table), Sec 4 (oracle seams) |
| BAUM-03 | Per-key breakdown sums to AUM; row for a key with no holdings; Not in AUM list | Sec 1, Sec 2, Sec 7 |
| BAUM-04 | Key-list balance agrees with the key's contribution | Sec 7 (S9 reader; writer stays untouched) |
| BAUM-05 | Wallet-only basis named on the key | Sec 3 (token written in the epilogue) |
| EXPO-02 | No exposure figure feeds AUM or its breakdown | Sec 4 and Sec 9 (static gate plus oracles), Sec 7 (G1, G2, G4, G5) |
| PROOF-01 | Every gate can fail | Sec 9 (neuter plan) |
</phase_requirements>

## Project Constraints (from CLAUDE.md)

- `AGENTS.md`: this is not the Next.js of training data; read `node_modules/next/dist/docs/` before writing UI code. **`node_modules` is absent in this worktree** (measured: `ls node_modules` empty), so the UI PR needs an install first.
- No USD magnitude in a log or a raise string (T-115-05). Counts and closed tokens only.
- mypy strict is a CI gate: `mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py`, run from `analytics-service/` (`.github/workflows/ci.yml:4845`). Local mypy 2.0.0 is installed. pytest only from `analytics-service/`.
- Every ship writes a CHANGELOG entry and a 4-digit VERSION bump (VERSION and package.json byte-equal); never write the CI skip tokens in a commit message or PR body; no AI authorship trailers per the user memory file (the harness attribution reminder says otherwise; the founder memory rule `no-ai-authorship-attribution` takes precedence over the reminder for this repo).
- TODOS.md holds open work only; a ship deletes the entries it closes. LOW and Info review survivors are not booked.
- DESIGN.md governs all UI decisions; the approved 289-UI-SPEC is already scoped to it.
- PROD reads and writes: this research did not touch PROD. Any later PROD read goes through MCP, marker query first.
- A new supabase/tests file or a new SQL arm is not part of this phase (no migration is needed; see Sec 6).

## Summary

The backend half is small and well-bounded. The curve is a plain sum: `allocator_equity_curve` adds each replayed unit's level per day, a rotated-out unit contributes 0 after its own last day, and a non-rotated unit whose window ended earlier is carried at its last level (`analytics-service/services/allocator_equity_derive.py:2802-2821`). The compose then writes the curve verbatim with `float(v)` and no rounding or scaling (`allocator_equity_compose.py:1049-1051`). So the last curve value equals the sum of each unit's last-day contribution by construction. I verified an independent statement of that rule against the real compose on every compose the existing suite makes: 399 composes across 22 test files (1,017 tests, all passing), 0 mismatches, including 11 composes with a carried (stale) unit, 83 with a rotated-out unit, 11 with a `k#holeN` segment and 0 with a NaN level.

The recommended insertion is to make the core report the per-unit last-day contribution from the very array it sums (an additive default field on `AllocatorEquity`), group units to their parent key in the compose using the existing `parent` map, assert the sum against `curve_rows[-1]` with `math.isclose`, raise `NavReconstructionError` on a miss (that route writes a refusal record instead of leaving a stale trustworthy row), and emit a top-level `key_terminals` list. The basis token and reading day cannot be known in the pure compose; they are written by the key-mode derive epilogue into `key_inputs` next to `anchor_asof` and passed through.

The venue findings that matter: a stored NAV mark is never created when the unrealised-PnL read failed (`build_mark_read` returns `"upnl_unreadable"`, `nav_marks.py:353-354`), and every stored mark's `nav_usd` is an equity figure. So the only wallet-only anchor is the **live-read arm on Bybit (and Binance)** when no stored mark exists. OKX is never wallet-only in code. MT5 is never wallet-only.

Three findings change the plan's shape and need a planner or orchestrator decision: (1) three existing tests pin exact key sets or a sha256 of the compose payload and will go red on an additive field (Sec 6); (2) S3's anchor-reason lines (dust, nonpositive, balance_error, native_unit...) have no payload source today, so the backend PR should add one small named list (recommended) or the UI must read `key_inputs` rows; (3) "priced through" under 288's literal wording is ambiguous for a carried key (Sec 2).

**Primary recommendation:** Backend PR = core `last_day_levels` + compose `key_terminals` with the asserted sum + epilogue `anchor_basis`/`anchor_read_day` + MT5 `credit` in `raw_payload`, plus the two oracles driven through the real venue read functions. Update the three pinned tests by extending their exclusion or key sets, never by re-pinning the sha.

## Architectural Responsibility Map

| Capability | Primary Tier | Secondary Tier | Rationale |
|------------|-------------|----------------|-----------|
| Per-key last-day level and the sum assertion | API / Backend (pure compose, Python) | Database (persisted JSONB row) | The curve and the terminals must come from one run; the assertion must precede the write |
| Basis token and reading day | API / Backend (key-mode derive epilogue) | — | Only the epilogue knows which anchor arm fired |
| Venue equity read (OKX `totalEq`, Bybit `totalEquity`, MT5 `equity`) | API / Backend (exchange.py, equity_reconstruction.py, job_worker MT5 read) | — | Anchors are read server-side with service credentials |
| MT5 credit storage | API / Backend (holdings poll) | Database (`allocator_holdings.raw_payload`) | Founder ruling: poll raw payload, no reader |
| AUM figure, S2 table, S3 list, S9 balance | Frontend Server (SSR readers in `queries.ts`) | Browser (client share formatting, `AllocatorExchangeManager`) | Display reads only; the UI never sums |
| Terminal-vs-key-list agreement (BAUM-04) | Frontend (reader re-point) | API (writer untouched in 289) | Changing the `account_balance_usdt` writer moves MT5 figures; held |

## Standard Stack

No package is added. Python 3.12 pinned (`analytics-service/.python-version`; local interpreter is 3.14.3 and ran the suite fine), pandas 3.0.1 local, pytest 9.0.2 with `asyncio_mode = auto` (`pytest.ini`). TypeScript side: the existing vitest/Next stack; `node_modules` must be installed in the worktree before any UI work (`node --version` v24.24.0 is present).

### Package Legitimacy Audit

No external package is installed by this phase. `Packages removed due to [SLOP]`: none. `Packages flagged [SUS]`: none. No `gsd_run query package-legitimacy check` call was needed.

## Architecture Patterns

### System Architecture Diagram

```
key-mode derive (per key, nightly + on refresh)           holdings poll (MT5 key)
  venue read ──► equity, open_unrealized, balance_error     account_info() ──► _fetch_mt5_account_rows
  (OKX totalEq / Bybit wallet / MT5 equity)                      raw_payload {currency, equity, balance, credit*}
        │                                                         (*new, None when not reported)
        ▼
  mark write (write-once, refused when upl unreadable)
        │
        ▼
  anchor ladder: arm1 stored mark for label day ─┐
                 arm2 older stored mark (stale)  ├─► anchor_usd, anchor_asof
                 arm3 live read                  ─┘   + anchor_basis*, anchor_read_day* (new, additive)
        │
        ▼  upsert allocator_equity_derived kind='key_inputs:<id>'
compose job (crawl-free): read key_inputs + csv returns
        │  anchors, flows, terminals, departed ends, basis meta*
        ▼
compose_allocator_equity (pure)
   per-unit replay (k, k#holeN) ─► allocator_equity_curve ─► curve + last_day_levels*
   group units by parent key ─► key_terminals* ─► assert isclose(sum, curve[-1]) else NavReconstructionError
        │
        ▼  payload {curve, returns, ..., key_terminals*}  (upsert, computed_at stamped by the job)
UI (held PR): extractTrustworthyDerivedSeries -> S1 figure; key_terminals -> S2, S9; named lists -> S3
```

### Recommended Project Structure (touch list)

```
analytics-service/
├── services/allocator_equity_derive.py   # AllocatorEquity.last_day_levels; loop in allocator_equity_curve; reader read_anchor_basis
├── services/allocator_equity_compose.py  # terminal_meta_by_key kwarg, key_terminals list, sum assertion
├── services/job_worker.py                # epilogue: _anchor_arm + anchor_basis/anchor_read_day (near 13154-13249); compose job reads them (near 21364) and passes via _compose closure (near 22186)
├── services/allocator_positions.py       # _fetch_mt5_account_rows: credit into raw_payload (1466-1468)
└── tests/                                # see Sec 9
```

### Pattern 1: additive, present-only payload fields
**What:** new optional fields, no version bump, reader that tolerates absence (167.1.2.2 D-15 voice, `job_worker.py:13250-13257`).
**When:** every new persisted field here.

### Anti-Patterns to Avoid
- **Building terminals from `anchors_by_key`:** wrong for carried, departed, clipped and hole-segment keys (the replay overwrites only the last level with the anchor; earlier levels are rolled).
- **Raising a plain exception from the compose:** only `NavReconstructionError` reaches `_compose_refused`, which writes the refusal record (`job_worker.py` about 22290-22320). Any other exception is classified `unknown` and retried while the stale row keeps rendering.
- **Re-pinning `_FIELDLESS_STITCHED_SHA256`:** forbidden by PROOF-01 ("re-pinned values ... never a close"). Exclude the new field from the hashed body and add a test proving the rest is byte-identical.

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| Per-key last-day level | A second implementation of the rotation/carry rule in the compose | A field returned by the core's own loop (`allocator_equity_derive.py:2808-2821`) | One source; the assertion then guards grouping, not duplicated math |
| Venue equity read | A new venue call for basis | The reads the derive already makes (`fetch_account_equity_and_upnl_usd`, stored marks) | No extra venue I/O (D-02) |
| Day formatting | New formatter | `formatDay`, `formatDayTime`, `formatUsd`, `formatPercent` | 289-UI-SPEC: no new formatter |
| Degrade copy | Inline strings | `src/lib/degrade-warnings.ts` registry + `DegradeLine` | 199 D-04 |

**Key insight:** the risky part is not the arithmetic, it is the day semantics of three different anchors; name them once in the epilogue.

## Answers to the nine research questions

### 1. Where the per-key levels are, and why the terminal sum equals the curve's last point

**Where the curve sums.** `compose_allocator_equity` replays each unit into `per_key_equity` (`allocator_equity_compose.py:852-883`), clips departed units to their end day (`:948-973`), builds `exit_seams = _departure_seams(...)` (`:1005-1009`) and calls `alloc = allocator_equity_curve(per_key_equity, seams=list(seg.seams) + exit_seams)` (`:1036-1038`). The curve rows are written verbatim: `{"date": str(d), "equity_usd": float(v)} for d, v in alloc.equity.items()` (`:1049-1051`). The sum is in the core, quoted verbatim [VERIFIED: analytics-service/services/allocator_equity_derive.py:2808-2821]:

```python
    for k, series in anchored.items():
        day_map = {str(d): float(v) for d, v in series.items()}
        ...
        contrib = pd.Series(day_map).reindex(union_days).ffill()
        if k in rotated_out:
            contrib = contrib.where(union_index <= key_last[k], 0.0)
        contrib = contrib.where(union_index >= key_first[k], 0.0).fillna(0.0)
        total = total.add(contrib, fill_value=0.0)
```

**The rule, per unit, on the union's last day `L`:**
- unit's own last day `>= L`: its level on `L` counts;
- unit's own last day `< L` and the unit is in any seam's `prev_keys` (`rotated_out`): contributes 0 (a rotation or an exit);
- unit's own last day `< L` and not rotated: its last level is carried forward (`ffill`), counted. This is the benign `stale_mark_carry`.

**How each shape folds in:**
- `k#holeN` segment units: every segment before the last is put in `departed_end` and `hole_exit_units` (`:833-838`), so it is rotated out by an exit seam or a coverage seam and contributes 0 on `L` (`hi < L` because the hole days follow). Only the last segment, which keeps the key's own id, can contribute. The `parent` map (`:727`, `:825`) maps every unit to its key.
- Departed keys (`departed_end_by_key`): clipped to `end` (`:954-970`); an exit seam rotates them out after `end` (`_departure_seams`, `:387-432`) unless `end == L` or the key is already rotated by coverage. A departed key whose `end == L` contributes its level on `L`.
- Native BTC keys: priced keys are ordinary units. A key with a missing live close arrives anchored at its realized USD level on its last priced day `P` with `departed_end[k] = P` (`job_worker.py:21407-21418`) and is rotated out, so it is a terminal only when `P == L`; otherwise it appears in `unpriced_native_keys`.
- No-capital exits and failing-key exits: both ride `departed_end`; same behaviour. A no-capital candidate the replay refuses is removed from every structure (`:884-903`), so it has no unit and no terminal.
- The key's level on `L` equals `anchor_usd` for a live key whose realized-terminal day is its series' last day: `replay_key_equity` overwrites only `series.iloc[n-1] = float(anchor)` (`allocator_equity_derive.py:1845-1856`). Exceptions: an emptied last day whose anchor is inside the emptied band stays exactly 0.0 (`:1832-1844`); a carried key's level is its own last level.

**Cases where "sum of terminals == curve last" could fail, and the verdict:**

| Case | Holds? | Handling |
|------|--------|----------|
| NaN level on the last day | `fillna(0.0)` turns it into 0 in the sum | none seen in 399 composes; core field must also read the post-`fillna` value so both agree |
| Float summation order | differs at about 1e-16 relative when grouped by parent | assert with `math.isclose(rel_tol=1e-9, abs_tol=1e-6)`; do NOT use `sum()` for exactness (Python 3.12 `sum` of floats is compensated, so it can differ from pandas' sequential add) |
| Rounding or scaling | none: the curve is written with `float(v)`; `_current_equity_weights` affects the return blend only, never the $ curve | n/a |
| Filtered keys (`equity is None`, removed fall-back keys, clipped-away departed keys) | consistent: the core iterates the final `per_key_equity` | n/a |
| Rotated-out unit whose own last day equals `L` | contributes its level on `L` | core must report membership, not just value, or a 0.0 emptied key is confused with a rotated-out 0 |

**Probe evidence [VERIFIED: scratch plugin `/private/tmp/claude-501/s/552213121432/scratchpad/probe/terminal_probe.py`, outside the repo; run3.log "1017 passed"]:** wrapping `allocator_equity_curve` and re-deriving the last-day sum from `per_key_equity` and the seams with the rule above matched `alloc.equity.iloc[-1]` on all 399 composes made by the 22 test files that import `compose_allocator_equity`, `run_derive_allocator_equity_job` or `allocator_equity_compose`: carried-unit composes 11, rotated-out 83, hole-segment 11, NaN 0, empty-curve calls 14. A new raise in the compose therefore trips no existing fixture, provided the implementation equals the rule.

**Recommended insertion (exact):**
1. `allocator_equity_derive.py`: add `last_day_levels: dict[str, float] = field(default_factory=dict)` to `AllocatorEquity` (`:1327-1340`; new last field with a default keeps every positional constructor valid, and only `tests/test_e2_equity_curve_layer.py:26,134` imports the class). In the loop at `:2808-2821` record `last_day_levels[k] = float(contrib.iloc[-1])` only for units that contribute on `L`: `key_last[k] >= union_days[-1]` or (`k not in rotated_out`). A rotated-out unit with `key_last < L` is omitted.
2. `allocator_equity_compose.py`: after `:1062` (`anchor_asof = days[-1]`), group `alloc.last_day_levels` by `parent.get(u, u)`: `level_usd` = sum over the key's units, `priced_through` = the max over those units of `max(per_key_equity[u].equity.index)` (the key's own last day, before carry).
3. Assert before building `payload` (`:1178`): `math.isclose(sum(level_usd), curve_rows[-1]["equity_usd"], rel_tol=1e-9, abs_tol=1e-6)` else `raise NavReconstructionError("compose: terminal sum disagrees with the curve's last point (n_keys=%d, n_terminals=%d)")`. Counts only. When `curve_rows` is empty, emit `[]` and skip the assertion.
4. Payload: top-level `key_terminals`, always present (possibly `[]`) on every payload this compose writes, so "field absent" means "row written before 289" (S1 pre-289 state). Entry, sorted by `api_key_id`: `{"api_key_id", "level_usd", "priced_through", "reading_day", "basis"}` with `basis in {"account_equity", "wallet_only", None}` and `reading_day` an ISO day or `None`. Field names are the planner's call (CONTEXT); this shape is the recommendation.
5. Keep terminals with `level_usd == 0.0` (an emptied-stretch key on its last day): the key holds a level on the curve, so BAUM-03's "a row for any key" holds; the UI prints `$0`.

**Raise route.** `NavReconstructionError` reaches `_compose_refused` (`job_worker.py` about 22290-22320), which calls `_persist_refusal(COMPOSE_REFUSED)` and returns a permanent FAILED, so the stale curve is replaced by the refusal record instead of rendering as trustworthy. With a no-capital candidate in play the job re-composes once on stored inputs (`:22332-22356`); a code defect then raises again and is refused. No retry loop.

### 2. Priced through and the reading day, per key

- **Priced through** comes from the compose itself: the key's own last index day in its replayed series, before the carry. For a live, current key it equals `L`. For a carried key (a stale-mark key still in the book, benign `stale_mark_carry`) it is the older day, and its level is the carried level. For a departed key it is the clipped `end`. For a hole-segmented key it is the last segment's last day.
- **Decision needed (OI-3 residue).** 288 S2 says "The last day the strategy has a value in the composed series." Read literally, a carried key has a value on every day through `L` (the curve carries it), which would make the column read `L` for every key and show nothing. The only reading that makes R3 informative is the key's own last replayed day. I recommend that reading and it is what the field above implements. Confirm with the orchestrator before the plan locks the field. [ASSUMED: intent of 288]
- **Reading day** is written by the epilogue and passed through: `anchor_read_day` in `key_inputs`. Recommended convention, one rule for all arms: the UTC day the reading labels, `mark_day_for(read instant)` (the UTC date minus one, `nav_marks.py:205-213`). For arm 1 and 2 that is `_anchor_mark.mark_day`; for arm 3 it is `mark_day_for(_mark_read_at).isoformat()`. Rationale: the stored marks already use this labelling, so a mark read at 00:25Z on 12-20 is "as of 12-19", the same day as the curve's last day, and S1 "As of" and S9 "as of" agree. Alternative (date part of `anchor_asof`) would print 12-20 beside a 12-19 curve. A live-read anchor's level sits on the series' last day `D` (`realized_terminal_day`), which can be older than the reading day; that is exactly why the two dates differ (FIND-04). [recommendation]
- Compose cannot parse `anchor_asof`: fixtures store it as a bare date (`tests/test_allocator_equity_inception.py:510`, `test_derive_allocator_equity_job.py:1406`) or an ISO instant. So the epilogue writes `anchor_read_day` explicitly and the compose validates it as a strict `YYYY-MM-DD` (`_strict_iso_day`, `allocator_equity_compose.py:130`).

### 3. The AUM basis token: venue x read-path table

The anchor ladder in the epilogue, quoted [VERIFIED: analytics-service/services/job_worker.py:13154-13236]:
- arm 1: `_anchor_mark` = the stored mark whose `mark_day` equals the label day `mark_day_for(_mark_read_at)` (`:13155-13164`);
- arm 2: `_anchor_mark = _stale_mark` = the last stored mark, when the live ladder is silent and the last mark is older than the label day (`:13210-13228`);
- arm 3: `_anchor_basis = float(equity)` the live read, for a non-native key with no mark (`:13171-13175`).

`_key_inputs_payload` is built at `:13237-13249` with `anchor_usd`, `anchor_null_reason`, `anchor_asof` (`_anchor_mark.marked_at` or now), `venue`.

A stored mark is never written on an unreadable open profit: `if upnl_unreadable or (open_usd is None and refusal is None): return "upnl_unreadable"` [VERIFIED: nav_marks.py:353-354], and `"upnl_unreadable"` is in `MARK_REFUSAL_TOKENS` (`:102-126`). Every mark's `nav_usd` is the venue's equity (`:318-327`; Bybit `nav_usd = totalEquity`, `equity_reconstruction.py:961`; OKX nav = `totalEq`, `job_worker.py:8649-8652`).

| Venue | Arm 1 / arm 2 anchor (stored mark `nav_usd`) | Arm 3 live anchor | Includes uPnL | Token |
|-------|----------------------------------------------|-------------------|---------------|-------|
| OKX | `totalEq` (`build_mark_read`, open = `upl`) | `totalEq` via `fetch_okx_total_equity_and_upl_usd` (`exchange.py:4465-4520`), `upl` read from the same response only to derive the realized terminal | yes (account equity) | `account_equity` always |
| Bybit | `totalEquity` (`_read_bybit_uta_mark`, `equity_reconstruction.py:831-961`; open = `totalEquity - totalWalletBalance`) | sum of every stable coin's `walletBalance` (`fetch_bybit_stable_wallet_with_status`, `exchange.py:4296-4375`; ccxt `total` is `walletBalance`) with a structurally 0.0 wedge | arm 1/2 yes; arm 3 **no** | arm 1/2 `account_equity`; arm 3 `wallet_only` |
| MT5 | `account_info().equity` (and native BTC priced at the day's close) | `account_info().equity` (`job_worker.py:10993-10995`, `equity = _mt5_equity` at `:11277`) | yes (equity = balance + floating profit; includes credit, see below) | `account_equity` always |
| Deribit (P-13, not made worse) | collapsed USD equity | collapsed equity | equity [ASSUMED, not read this session] | `None` (unnamed) |
| Binance (P-13) | marked equity via `_fetch_current_equity` | USDT `total` (free + locked), wedge 0.0 (`exchange.py:4578-4592`, `4607-4608`) | arm 3 no | arm 3 `wallet_only` (true by the docstring), arm 1/2 `account_equity`; harmless to name |
| sFOX | last observed `usd_value`, open 0.0 | n/a | wallet | `None` (unnamed) |

**When is an anchor wallet-only, precisely:** arm 3 on Bybit or Binance, i.e. no stored mark exists for the key at all (a Bybit key whose mark is refused every day AND has no earlier stored mark), or the equity ladder refused it and no older mark exists. If an older mark exists the stale arm (arm 2) takes over: equity basis, older reading day (this is id-17-BYBIT-1 today, anchor from 2026-11-30, FIND-04). **OKX can never be wallet-only:** the anchor field is `totalEq` on every arm. An unreadable `upl` (`upnl_unreadable`) only refuses the mark and zeroes the wedge; `fetch_account_equity_and_upnl_usd` still returns `totalEq` as `equity`. For OKX the "uPnL read failed" case therefore surfaces as an older reading day (arm 2) or a live `totalEq`, never as wallet-only. State this in the UI plan: the wallet-only line can only appear on Bybit or Binance today, and Phase 301 may remove it for Bybit.

**Venue doc quotes (reused from 287-BASE03.md "Venue documents read", fetched 2026-12-20T04:22:55Z) [CITED]:**
- OKX `GET /api/v5/account/balance` (https://www.okx.com/docs-v5/en/#trading-account-rest-api-get-balance): "totalEq: Total account assets denominated in `USD`"; "upl: Unrealized PnL across all open cross-margin positions at the account level, in `USD`."; "adjEq: Adjusted equity in `USD`: `totalEq` minus haircut discounts applied to non-stablecoin collateral assets."; "details.eq: Equity of currency"; "details.cashBal: Cash balance"; "details.upl: The sum of the unrealized profit & loss of all margin and derivatives positions of currency."; "details.eqUsd: Equity in `USD` of currency" (re-fetched this session). **The page does not state in so many words that `totalEq` contains `upl`**; the repo relies on it (`exchange.py:4468-4480`). The oracle must therefore assert AUM == the `totalEq` fixture value, which is the field the phase uses "as it is".
- Bybit `/v5/account/wallet-balance` (https://bybit-exchange.github.io/docs/v5/account/wallet-balance): "totalEquity: Account total equity (USD): ∑Asset Equity By USD value of each asset"; "totalWalletBalance: Account wallet balance (USD): ∑Asset Wallet Balance By USD value of each asset"; "totalMarginBalance: Account margin balance (USD): totalWalletBalance + totalPerpUPL".
- MQL5 `ACCOUNT_EQUITY` (https://www.mql5.com/en/docs/constants/environment_state/accountinformation): "ACCOUNT_BALANCE: Account balance in the deposit currency | ACCOUNT_CREDIT: Account credit in the deposit currency | ACCOUNT_PROFIT: Current profit of an account in the deposit currency | ACCOUNT_EQUITY: Account equity in the deposit currency"; no formula on the page. The Python `account_info()` page lists `balance, credit, profit, equity` (https://www.mql5.com/en/docs/python_metatrader5/mt5accountinfo_py).
- **New this session, closes 287 A1 for the Trading Report definition** (https://www.metatrader5.com/en/terminal/help/trading/report, fetched 2026-12-20): "The equity is calculated as Balance + Credit - Commission +/- Floating profit/loss - Blocked." and, for Balance, "The value also includes the amount of credit, if there is any in the account." This is the terminal's report definition, not the `AccountInfoDouble` field's, and the two sentences are not mutually consistent; so whether `account_info().equity` includes credit remains a measurement the stored credit field will settle. Do not use credit in AUM (F-9, frozen).

**Where the token is written (pure compose cannot know):** in the epilogue, beside `anchor_asof` at `job_worker.py:13237-13249`. Set `_anchor_arm` at the two assignment sites of `_anchor_mark` (`:13162` arm 1, `:13227` arm 2); default arm 3. Add one pure module-level helper, for example `anchor_basis_for(venue, arm) -> Literal["account_equity","wallet_only"] | None`, holding the table above, and write `anchor_basis` and `anchor_read_day` into `_key_inputs_payload` (additive, present-only for named venues). A single helper keeps Phase 301's later change to the Bybit live arm to a one-line table edit, guarded by the table test in Sec 9.

### 4. Making the BAUM-02 oracles able to fail

**The existing harness bypasses the venue read.** `derive_key_ccxt` patches the whole function: `patch("services.exchange.fetch_account_equity_and_upnl_usd", new=AsyncMock(return_value=(equity, False, upl, upnl_unreadable)))` [VERIFIED: tests/test_nav_marks_compose_roundtrip.py:195-198]. An oracle built on it is circular: it hands the epilogue an equity number and a notional never reaches it. The oracles need a sibling helper that leaves `fetch_account_equity_and_upnl_usd` real and fills the fake exchange object instead:
- **OKX:** `ctx.exchange.private_get_account_balance = AsyncMock(return_value={"data": [{"totalEq": ..., "upl": ..., "details": [...], ...}]})` (the function awaits exactly that call, `exchange.py:4496`). `_build_ctx` (`tests/test_derive_broker_dailies_dualmode.py:73-90`) already makes `ctx.exchange = AsyncMock()` and stubs `privateGetAccountPositions`.
- **Bybit:** the live arm reads `exchange.fetch_balance()` (`exchange.py:4330`); the mark reads `fetch_balance()` plus `privateGetV5AccountInfo()` (`equity_reconstruction.py:897-898`). Fixture shapes already exist in `tests/test_nav_marks_bybit_uta.py` (`:157`, `:219`, `:358`).
- **MT5:** the derive reads `account_info()` through `Mt5Session`; use the transport doubles in `tests/test_allocator_positions_non_ccxt.py` (`_RecordingMt5Transport`, `_account()` at `:590-615`) for the holdings poll, and the existing MT5 key-mode case `test_mt5_usd_key_mode_compose_reproduces_every_mark` (`tests/test_nav_marks_compose_roundtrip.py:763`) for the derive.
- Reuse `_key_inputs_payload(capture, key)` (from `tests/test_allocator_equity_dropped_day_pnl.py`) and `compose_curve` (`tests/test_nav_marks_compose_roundtrip.py:235-284`) to carry what the derive persisted into the real compose, then read the new `key_terminals`.

**Oracle A (leveraged perp, notional far above equity).** Fixture: OKX balance response with `totalEq` = 10,000, `upl` = 500, and the account-level notional field set to 1,000,000 (`notionalUsd`, the OKX account-level field for position notional [ASSUMED: not read in the docs this session; verify against the response sample before relying on the name]); `allocator_holdings` rows for the same key carrying a derivative with `value_usd` = 1,000,000. Assert: `key_inputs.anchor_usd == 10,000.0`; the compose terminal `level_usd == 10,000.0` and the curve's last point equals it; no field of the terminal or the anchor equals 1,000,000. Repeat for Bybit (wallet-balance with `totalEquity` 10,000 and a position value 1,000,000 in the positions fixture; the mark must still be `totalEquity`) and MT5 (`account_info` equity 10,000, margin/leverage fields large, open positions not read at all).

**Oracle B (uPnL never counted twice).** Fixture where the equity field already contains the open profit AND the venue reports it separately: OKX `totalEq` 10,000 with `upl` 500; Bybit `totalEquity` 10,000, `totalWalletBalance` 9,500; MT5 `equity` 10,000, `balance` 9,500, `profit` 500. Assert: terminal `level_usd == 10,000` (never 10,500); `realized_terminal_usd == 9,500` (equity minus open profit, the writer basis, `job_worker.py` derive); `open_pnl` is consumed only for the realized terminal.

**Why they can fail (neuter plan in Sec 9):** both go RED under `_anchor_usd = _anchor_basis + open_unrealized_usd`, under reading the notional field in `fetch_okx_total_equity_and_upl_usd`, and under a `value_usd` holdings sum feeding the anchor.

### 5. MT5 credit

- `Mt5Client.account_info()` returns `_materialize(info)`: `{str(k): _coerce(v) for k, v in asdict().items()}` over the whole namedtuple (`mt5_client.py:3112-3120`, `:1342-1348`). The MQL5 Python docs list `credit` among the fields (Sec 3), so it already arrives in the dict. No facade change. The gateway is the third-party `mt5linux==0.1.9` rpyc proxy of the `MetaTrader5` module (`mt5_client.py:1300-1322`), not repo code, so no separate deployable changes. [VERIFIED: code read; the claim that the gateway forwards `credit` rests on the module's namedtuple, [ASSUMED] until one live poll after deploy shows a non-None value]
- `_fetch_mt5_account_rows` builds the row at `allocator_positions.py:1448-1469`; `raw_payload` is `_cap_raw_payload({"currency": ccy, "equity": equity, "balance": balance})` [VERIFIED: allocator_positions.py:1466-1468]. `balance` shows the house "not reported" pattern: `raw_balance = info.get("balance")`, `float(...)` in a `try`, `None` on `TypeError`/`ValueError`/non-finite (`:1326-1336`). Copy that exact shape for `credit` (diagnostic, never fail-loud), store `None` when absent, never 0.0.
- The cap: `RAW_PAYLOAD_CAP_BYTES`, about 4 KB; replacement is `{"truncated": True, "preview": ...}` (`:491-502`). One extra float cannot approach it.
- **Tests that pin the key set:** `tests/test_allocator_positions_non_ccxt.py:1071` asserts `row["raw_payload"] == {"currency": "BTC", "equity": 0.4213, "balance": 0.4}`; it must become `{..., "credit": None}` (the fixture `_account()` carries no credit). Add: credit present, absent, NaN, non-numeric (mirrors `test_mt5_missing_balance_never_kills_a_healthy_equity_sync`, `:872-910`), credit never changes `value_usd`/`quantity`, and negative-equity row keeps credit.
- Readers: `job_worker.py:7867` reads only `raw_payload.price_gap`; TS never reads `raw_payload` except type definitions (`src/lib/database.types.ts`, a mention in `portfolio-exposure.test.ts:353` that it must not be selected). The column is plain `jsonb` with no shape constraint (`supabase/schema/baseline.sql:14498`). Additive is safe here.

### 6. "Additive" verification

Python tests that will break on an additive field (all verified by reading):

| Test | Pin | Remedy |
|------|-----|--------|
| `tests/test_allocator_equity_writer_basis.py:1455-1466` `_stable`, used at `:1496` and `:1522` (4 params each, 8 tests) | sha256 of the whole compose payload minus `inputs` and `flags`; a new top-level `key_terminals` changes the hash | Add `key_terminals` to the keys `_stable` drops (the SFH-02 precedent already drops fields from the hash) and add one test proving the remaining body hashes to the unchanged `_FIELDLESS_STITCHED_SHA256` byte for byte. That test is also the strongest evidence for "the backend PR moves no displayed figure". Do NOT re-pin the sha |
| `tests/test_nav_marks_compose_roundtrip.py:427` and `:442` | `set(ki) == {...}` exact key sets of `key_inputs` | Add `anchor_basis`, `anchor_read_day` (and a pin that they are absent for an unnamed venue) |
| `tests/test_allocator_equity_dropped_day_pnl.py:1035` | exact key set for a Binance key | Add the two fields (Binance is named `wallet_only`, or leave unnamed and keep the set; planner's call, but the test must state which) |
| `tests/test_allocator_positions_non_ccxt.py:1071` | exact `raw_payload` dict | Sec 5 |
| `tests/test_allocator_equity_writer_basis.py:1605` `_PARTLY_EMPTY_INPUT_KEYS` | exact `inputs` key set | Not affected if `key_terminals` stays top-level (recommended). Placing it under `inputs` would break it |

Tests that compare payloads but ignore unknown fields (e.g. `test_deribit_key_mode_options_basis.py:262-263` drops `anchor_asof`) were not found to pin a full dict beyond the above; a final `grep -n "== {" tests/*.py` over key_inputs/equity-curve payload assertions belongs in the plan's Wave 0.

TypeScript readers are permissive: `trustworthyDerivedCurve`/`extractTrustworthyDerivedSeries` read named fields only (`queries.ts:4495-4600`), `readUnpricedNativeAccounts` and `readFailingKeyExits` read named lists, there is no zod schema on the `equity_curve` or `key_inputs` payload (the only zod mention in `queries.ts` is the `api_keys` row parser at `:3706`). `AllocatorExchangeManager` reads `key_inputs` rows through `departedAnchorOf` (`:860-880`) by field name. An added field is invisible to them. No SQL change: payloads are `jsonb`.

Sequencing note: until each key's next derive runs, `key_inputs` rows lack `anchor_basis`. The first compose after deploy therefore emits `basis: null` and `reading_day: null` for every key; the UI must treat null as "not recorded" and print no basis line (never a guessed one). The nightly derive and the post-derive compose enqueue self-heal this (`job_worker.py:13068-13085`).

### 7. UI PR readers, files and pinned strings

**S1 AUM headline.** Figure = `equityDailyPoints.at(-1).value`, valid only when `extractTrustworthyDerivedSeries` accepts the row (`queries.ts:4533-4570`; `version === 2`, `is_trustworthy === true`). Stamp: `derivedCurveComputedAt` (`queries.ts:3248`, set at `:5229`), which is non-null only when `trustworthyDerivedCurve` accepts. `GlancePanel` (`app/(dashboard)/allocations/components/GlancePanel.tsx`) takes `liveBaselineMetrics`, `holdingsSummary`, `allKeysStale`, `noteBelow` (`:76-82`) and must gain the AUM inputs. `AumRow` goes first inside the section, above the three `Group`s (`:150-235`). The glance stamp currently reads `Figures through ... · holdings read ...` (`:139-150`), a different stamp that stays for the return and risk cells.

**New payload fields** (`getMyAllocationDashboard`'s derived-history producer, `queries.ts:5100-5330`): `keyTerminals` parsed defensively from `derivedPayload.key_terminals` (string id the owner holds, finite `level_usd`, calendar-valid days, closed `basis` set; a malformed entry is counted and logged by counts only, as `readFailingKeyExits` does at `:4441-4500`), absent array = pre-289. `apiKeys` (`queries.ts:3086-3101`) gains `history_inclusion` and `account_currency` (R6).

**S2/S3 sources.** Terminals feed S2. For S3 the existing named lists are `unpriced_native_keys` (`readUnpricedNativeAccounts`), `no_capital_exited_keys` (no TS reader exists yet: grep found none), `failing_key_exits` (`readFailingKeyExits`), plus `api_keys.sync_status` and `departedHistoryInclusion` (`src/lib/departed-history.ts`, reasons at `:278-290`, `:352`). **Gap:** `anchor_null_reason` (dust, nonpositive, balance_error, nonfinite, flow_drop, native_unit) is not in the `equity_curve` payload at all. The compose already receives it as `null_anchor_reasons` (`allocator_equity_compose.py:626`). Recommendation: the backend PR adds an additive `key_omissions` list `[{"api_key_id", "reason"}]` (closed reason tokens, no amount), same sha-pin treatment as `key_terminals`, so S3 reads one payload and the UI never reads `key_inputs` rows (R1 and the owner-RLS `key_inputs` read in `AllocatorExchangeManager` stay a departed-key-only path). Needs orchestrator OK because CONTEXT names the existing lists as the source. The alternative (UI reads `key_inputs:<id>` per key) re-creates cross-row reads and extra census surface.

**Re-pointed rows.**
- G1: `GlancePanel.tsx:213-228` Cell `label="Allocation equity"` `testId="glance-book-equity"` becomes `Strategies`; `unreportedDerivativeCaption` (`book-figures.ts:112-117`) loses its subject (OI-1).
- G2: `HoldingsTabPanel.tsx:736` prints `Allocation equity {formatUsd(bookEquity)}` and `:741` carries a sentence naming "the Allocation equity header above"; `bookEquity` is computed at `:552` with `bookEquityUsd(holdingsSummary)`. 288 wants `Positions · read {day}`; HEAD prints the day through `formatCloseDay(readDay)` (`holdingsReadDay`, `book-figures.ts:131-141`).
- G4: `DUST_RULE_CAPTION` (`lib/dust.ts:47-48`) and the denominator passed to `isDust` (`dust.ts:33-44`) from `HoldingsTabPanel.tsx`; AUM must be handed down as a prop (`AllocationsTabs.tsx:658` currently computes `bookEquityUsd(props.holdingsSummary ?? [])`, passed at `:1051` into `AddAllocationFlow`).
- G5: `AddAllocationFlow.tsx:504-508` share line `of your allocation equity ({formatUsd(bookEquityUsd)})`.
- **Strings the spec does not list:** `lib/add-allocation.ts:32-34` (`"We cannot size this allocation until your allocation equity is available."`) and `:39-40` (`aboveBookEquityMessage`: `Enter an amount up to your allocation equity (...)`), which also validates against `bookEquityUsd` and persists `percent_allocated: (parsed.value / bookEquityUsd) * 100` (`:137`); `ScenarioComposer.tsx:7329` (`"Notional needs live allocation equity ..."`); aria-labels "Allocation equity curve" (`AllocationDashboardV2.tsx:268`, `PortfolioImpactPanel.tsx:867`) which are chart labels and may stay. Decide in the plan whether `add-allocation.ts` follows G5 (it is the same denominator; recommended) or is explicitly left.
- **Holdings-sum consumers outside the G-list that are not S1/S2 inputs:** `ScenarioComparePanel.tsx:233-237` and `ScenarioComposer.tsx:3107-3190, 3328-3342` (`equityByApiKeyId` summed from `holdingEquityContribution`, the Scenario Notional base) and the commit route's `serverAumUsd` (`src/app/api/allocator/scenario/commit/route.ts:780-880`, audit size at decision). They do not feed AUM or its breakdown, so EXPO-02 as written is met; name them in the plan as deliberate non-changes so a reviewer does not read them as misses.

**Tests that pin the strings that change** (found by grep for `allocation equity|Book equity`): `AllocationsTabs.addalloc.test.tsx`, `components/AddAllocationFlow.test.tsx`, `components/AllocateDialog.test.tsx`, `components/GlancePanel.scenario-parity.test.tsx`, `components/GlancePanel.test.tsx`, `components/ScenarioComposer.test.tsx`, `HoldingsTabPanel.dust.test.tsx`, `HoldingsTabPanel.positions-header.test.tsx`, `HoldingsTabPanel.unpriced-check.test.tsx`, `lib/add-allocation.test.ts`, `lib/book-figures.test.ts`, `lib/dust.test.ts` (`:118` pins `DUST_RULE_CAPTION` verbatim), `components/portfolio/PortfolioImpactPanel.test.tsx`. Census tests to run: `copy-census.test.ts`, `degrade-warning-scan.test.ts`, `holdings-history-reader-census.test.ts`, `unbounded-select-census.test.ts` (a new owner read of `allocator_equity_derived` in `AllocatorExchangeManager` must be bounded), `public-truth-census.test.tsx`.

**S9 / BAUM-04.** Writer of the MT5 USD key-list value: the `sync_trades` job's MT5 balance arm: `_fetch_mt5_account_balance` (`job_worker.py:933-1060`, `account_info().equity`) fed through `advance_sync_cursor(p_account_balance=...)` whose SQL is `account_balance_usdt = COALESCE(p_account_balance, account_balance_usdt)` (`supabase/migrations/20260602173710_advance_sync_cursor_claim_token_fence.sql:142`). The derive's `_persist_account_unit` writes `account_balance_usdt` only for a native (BTC) key (`job_worker.py:10261-10295`) and the unit code alone for a USD-family key. That explains the measured split without a PROD read: BTC keys agree because the derive writes them every day; USD MT5 keys carry whatever the strategy-bound sync last wrote (a failed read returns `None` and COALESCE keeps the old number, so a stale high figure survives), and allocator-only keys have no writer (null). [VERIFIED: code paths; the per-key staleness of the six disagreeing values is CONTEXT's PROD re-measure, not re-measured here]. The writer is not touched in 289 (CONTEXT). The held UI PR re-points `balanceSegment()` (`AllocatorExchangeManager.tsx:343-374`) to the terminal.

**How the key row reads the terminal.** `AllocatorExchangeManager` already makes an owner-RLS browser read of `allocator_equity_derived` (`:866-880`, `kind in key_inputs:<id>`); `getMyAllocationDashboard` reads `kind = 'equity_curve'` with the user client (`queries.ts:5577-5582`). The Profile tab needs the same `equity_curve` read (one row, owner select). A user's book is role-agnostic: eligibility is `is_active AND sync_status IS DISTINCT FROM 'revoked' AND disconnected_at IS NULL` (`allocator_equity_derive.py:404-421`), so a manager key that is active also sits in its owner's book. Keys with no terminal: dust, nonpositive, balance_error, native_unit/native_unpriced, revoked, disconnected-and-excluded, a shared-account duplicate counted through its holder (`excluded_shared`, `job_worker.py:20851`; 295 owns that), and any key on a pre-289 payload. S9 for those keeps the shipped `api_keys` read (OI-7, candidate not ruled).

### 8. Parallel-phase collisions

- **Phase 300** (worktree `/Users/helios-mammut/claude-projects/quantalyze-300`, `git diff origin/main...HEAD`): `job_worker.py` hunks at the import `from services.nav_marks_apply import (...)` (about `:317`), a new `_FrozenRealizedEra` and `_realized_era_frozen_at_first_mark` block after `_ccxt_full_history_verdict` (about `:6805`, +114 lines), and two hunks inside `run_derive_broker_dailies_job` at about `:12284-12296` (+74/-5), plus `tests/test_bybit_first_mark_freeze.py` (1,405 lines, new). Our epilogue edits sit at `:13154-13249` (inside `_run_key_mode_compose_epilogue`, which starts at `:13068`), the compose job's key_inputs read at `:21364` and the `_compose` closure at `:22186-22270`. No textual overlap; the nearest 300 hunk ends about 600 lines above the epilogue. Avoid: the Bybit realized-era block, the marks-apply apply seam, and the lines between `:12284` and `:12500`.
- **Phase 301** (worktree `quantalyze-301`): at HEAD it holds only docs (research, patterns, validation); its first deliverable is a read-only probe that imports `services.equity_reconstruction` and `nav_marks.MARK_REFUSAL_TOKENS`. Its later fix plans own `_read_bybit_uta_mark` (`equity_reconstruction.py:831-961`), `fetch_bybit_stable_wallet_with_status` (`exchange.py:4296-4375`), the Bybit branch of `fetch_account_equity_and_upnl_usd` (`:4604-4606`), and the Bybit live arm `_anchor_basis = float(equity)` (`job_worker.py:13171-13175`). 289 must not edit any of them. The coupling to flag: 289's table says Bybit arm 3 is `wallet_only`. If 301 changes that arm to a marked or BTC-counted figure, the one-line table in `anchor_basis_for` must change in 301's PR; the Sec 9 table test fails loudly if it does not. Re-check the merge against `origin/main` before the push (CONTEXT).

### 9. Validation Architecture and PROOF-01 plan

#### Test Framework
| Property | Value |
|----------|-------|
| Backend framework | pytest 9.0.2, `asyncio_mode = auto`, run from `analytics-service/` (`pytest.ini`) |
| Backend quick run | `cd analytics-service && python3 -m pytest tests/test_allocator_equity_terminals.py -x -q` (new file; about 10 s) |
| Backend regression | the 22 compose-touching files: `python3 -m pytest $(grep -lE 'compose_allocator_equity\|run_derive_allocator_equity_job\|allocator_equity_compose' tests/*.py) -q` (1,017 tests, 17.6 s measured) |
| Type gate | `mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py` (from `analytics-service/`) |
| UI framework | vitest + testing-library; needs `npm ci` first (no `node_modules` in this worktree) |
| Phase gate | backend suite green plus mypy; UI PR green and held |

#### Phase Requirements to Test Map
| Req | Behavior | Type | Command / file | Exists |
|-----|----------|------|----------------|--------|
| BAUM-01 | terminals sum to the curve's last point on every fixture shape (single live, two live, carried key, rotated-out key, departed `end == L`, `k#holeN`, native T1 exit, no-capital exit, failing exit) | unit | `tests/test_allocator_equity_terminals.py` | Wave 0 |
| BAUM-01 | a tampered core value makes the compose raise `NavReconstructionError`, no payload | unit | same file, monkeypatch core `last_day_levels` | Wave 0 |
| BAUM-01 | nothing else in the payload moved: payload minus `key_terminals` hashes to `_FIELDLESS_STITCHED_SHA256` | unit | `tests/test_allocator_equity_writer_basis.py` (new test beside `:1496`) | Wave 0 |
| BAUM-03 | a key with no holdings rows has a terminal; a key left out by name has none and stays in its list | unit | terminals file | Wave 0 |
| BAUM-02 | oracle A, leveraged perp, OKX, Bybit, MT5 through the real venue read | integration | `tests/test_aum_venue_oracles.py` (new), helper sibling to `derive_key_ccxt` | Wave 0 |
| BAUM-02 | oracle B, no double count, same three venues | integration | same file | Wave 0 |
| BAUM-05 | venue x arm basis table: OKX all arms `account_equity`; Bybit arm 1/2 `account_equity`, arm 3 `wallet_only`; MT5 `account_equity`; OKX with `upnl_unreadable` plus an older mark is `account_equity` with the older `anchor_read_day`; Deribit/sFOX unnamed | integration | same file | Wave 0 |
| BAUM-05 | legacy `key_inputs` row (no basis fields) gives `basis: null` and composes unchanged | unit | terminals file | Wave 0 |
| BAUM-05 | malformed `anchor_basis`/`anchor_read_day` read as None, never raise | unit | terminals file | Wave 0 |
| MT5 credit | present, absent, NaN, non-numeric; value unchanged | unit | `tests/test_allocator_positions_non_ccxt.py` | edit existing + new |
| EXPO-02 | static gate: `allocator_equity_compose.py` and the new epilogue helper do not reference `allocator_holdings`, `value_usd`, `notional`, `holdingEquityContribution` | unit (source scan) | terminals file | Wave 0 |
| UI S1/S2/S3/S9, G1/G2/G4/G5, EXPO-02 import census | see Sec 7 list | vitest | UI PR | UI Wave 0 |

#### Sampling Rate
- Per task commit: the new test files plus `tests/test_nav_marks_compose_roundtrip.py`.
- Per wave merge: the 22-file compose set and mypy strict.
- Phase gate: `python3 -m pytest -q` from `analytics-service/` plus mypy before `/gsd-verify-work`.

#### Wave 0 Gaps
- [ ] `tests/test_allocator_equity_terminals.py` (terminals, assertion, legacy rows, static EXPO-02 scan).
- [ ] `tests/test_aum_venue_oracles.py` (oracles A and B, basis table) with a `derive_key_ccxt` sibling that leaves `fetch_account_equity_and_upnl_usd` real.
- [ ] Update the pinned tests in Sec 6 in the same commit as the code that breaks them.
- [ ] UI: `npm ci`, and a vitest census that no S1/S2 file imports `bookEquityUsd` or `holdingEquityContribution`.

#### PROOF-01 neuter plan (byte backup, neuter, RED with the named arm first, `cp` back, `cmp`, GREEN; verbatim in the plan SUMMARY)

| Gate | Neuter edit | Expected first RED |
|------|-------------|--------------------|
| Terminal sum assertion | change the `isclose` branch to never raise, or drop hole-segment units from `last_day_levels` | `test_terminal_sum_disagreement_raises` (raise neutered) and `test_terminals_sum_to_curve_last[hole_segment]` |
| Terminals exclude rotated-out | record `contrib.iloc[-1]` for every unit including rotated-out ones | `test_terminals_sum_to_curve_last[rotated_out]` |
| Carried key priced-through | set `priced_through` to `L` for every key | `test_carried_key_priced_through_is_its_own_last_day` |
| Basis table | flip Bybit arm 3 to `account_equity` | `test_basis_table[bybit-live-arm]` |
| Basis for wallet-only never silent | skip writing `anchor_basis` in the epilogue | `test_basis_table[...]` (field set) and `test_no_marks_key_inputs_are_unchanged` updated pin |
| Oracle A | in `fetch_okx_total_equity_and_upl_usd` read the notional field instead of `totalEq`; or add the holdings `value_usd` sum to the anchor | `test_oracle_leveraged_perp_aum_equals_equity[okx]` |
| Oracle B | `_anchor_usd = _anchor_basis + open_unrealized_usd` in the epilogue | `test_oracle_no_double_count[okx]` (and `[mt5]` with `profit`) |
| MT5 credit | remove the `"credit"` key from `raw_payload` | `test_mt5_credit_is_stored` |
| Additive claim | add a changed value to the curve | the byte-equal sha test beside `:1496` |
| EXPO-02 static scan | add the word `value_usd` to a compose-path file | `test_compose_path_never_reads_holdings` |
| UI S1 source | make `GlancePanel` read `bookEquityUsd` for the AUM figure | the S1 test naming the curve last point |
| UI copy removal | put `of your allocation equity` back | the absence assertion for each of the four leaving strings (RED before removal, Rule 9) |

Never use `git checkout`, `restore` or `stash` for the restore; use the byte backup. No loosened tolerance, re-pinned sha, new skip or waiver counts as a close.

## Common Pitfalls

### Pitfall 1: a raise that is not `NavReconstructionError`
**What goes wrong:** the stale curve keeps rendering and the job retries forever. **Avoid:** raise `NavReconstructionError`; test that the job upserts a refusal record, not a curve.

### Pitfall 2: asserting with `sum()`
Python 3.12's float `sum` is compensated and can differ from pandas' sequential add by an ulp. Use `math.isclose` with the stated tolerances.

### Pitfall 3: mistaking a 0.0 emptied key for a rotated-out key
Report membership from the core, not just values; otherwise an emptied key loses its row or a rotated-out key gains a fake one.

### Pitfall 4: a departed key whose `end == L`
It has a terminal and may also carry an S3 "disconnected, history counted" line. The UI must show it once (terminal wins in S2; S3 skips a key that has a terminal). Rare, measured by reasoning not by a fixture. Add a compose fixture.

### Pitfall 5: stitched shared accounts
Terminals key on the kept key id only. Source keys excluded as shared (`excluded_shared`) have no terminal and no named list: BAUM-03's "a row for any key" is unmet for them until 295 COUNTONCE. Name the gap in the plan.

### Pitfall 6: re-pinning the sha test
See Sec 6. Exclude the field, then prove the remainder byte-equal.

### Pitfall 7: OKX `notionalUsd` name
[ASSUMED]. Read the real response sample before fixing the fixture field name; the test must put the huge number in whatever field the venue actually reports.

## Code Examples

```python
# Source: allocator_equity_derive.py allocator_equity_curve loop (verified), sketch of the additive field
last_day_levels: dict[str, float] = {}
...
for k, series in anchored.items():
    ...
    contrib = contrib.where(union_index >= key_first[k], 0.0).fillna(0.0)
    if key_last[k] >= union_days[-1] or k not in rotated_out:
        last_day_levels[k] = float(contrib.iloc[-1])
    total = total.add(contrib, fill_value=0.0)
...
return AllocatorEquity(total, {...}, frozenset(reasons), last_day_levels=last_day_levels)
```

```python
# compose, after anchor_asof is set and before payload is built
by_parent: dict[str, float] = {}
for unit, level in alloc.last_day_levels.items():
    by_parent[parent.get(unit, unit)] = by_parent.get(parent.get(unit, unit), 0.0) + level
if curve_rows and not math.isclose(
    sum(by_parent.values()), curve_rows[-1]["equity_usd"], rel_tol=1e-9, abs_tol=1e-6
):
    raise NavReconstructionError(
        f"compose: key terminals disagree with the curve's last point "
        f"(n_terminals={len(by_parent)}, n_units={len(alloc.last_day_levels)})"
    )
```

```python
# job_worker epilogue, beside anchor_asof
_key_inputs_payload["anchor_basis"] = anchor_basis_for(venue, _anchor_arm)  # present-only when not None
_key_inputs_payload["anchor_read_day"] = _anchor_read_day
```

## State of the Art

| Old | Current | Impact |
|-----|---------|--------|
| "Allocation equity" = holdings sum (`bookEquityUsd`) standing as AUM | AUM = curve's last point with a per-key breakdown from the same compose | holdings become exposure only |
| 287 A1 "no vendor quote for MT5 equity" | MT5 Trading Report help states Balance + Credit - Commission +/- floating - Blocked | credit stored, not used |

## Runtime State Inventory

Not a rename or migration phase. One data-shape note: `allocator_equity_derived` `equity_curve` rows written before 289 lack `key_terminals`, and `key_inputs` rows lack `anchor_basis` until each key's next derive. No stored row is rewritten by hand (P-7). `allocator_holdings.raw_payload` for MT5 rows lacks `credit` until the next poll. No data migration; no SQL migration.

## Environment Availability

| Dependency | Required By | Available | Version | Fallback |
|------------|------------|-----------|---------|----------|
| python3 | backend tests | yes | 3.14.3 (CI and `.python-version` 3.12) | none needed; run mypy and one pass on 3.12 in CI |
| pytest, pandas, mypy | backend | yes | 9.0.2, 3.0.1, 2.0.0 | none |
| node | UI | yes | v24.24.0 | none |
| `node_modules` in the 289 worktree | UI PR | **no** | none | `npm ci` before UI work |
| Supabase MCP / PROD | BAUM-04 re-measure | not used here | MCP servers `supabase-test` and playwright timed out at session start; railway tools listing failed | the orchestrator already holds the 2026-12-20 reading (CONTEXT) |

## Assumptions Log

| # | Claim | Section | Risk if Wrong |
|---|-------|---------|---------------|
| A1 | 288 S2 "priced through" intends the key's own last replayed day, not "carried through" | Sec 2 | the S2 column is uninformative or the field is renamed after UI ships (costly) |
| A2 | The `mt5linux` gateway forwards `credit` in the account namedtuple | Sec 5 | credit stores None for every key; one post-deploy poll settles it, no code change |
| A3 | OKX account-level `notionalUsd` is the notional field | Sec 4, Pitfall 7 | oracle A's fixture uses the wrong field name and cannot fail under the stated neuter |
| A4 | Deribit and sFOX anchors are best left unnamed (basis `None`) | Sec 3 | UI shows no basis line for a Deribit key; low |
| A5 | `reading_day = mark_day_for(read instant)` is the convention founders expect for S9 "as of" | Sec 2 | S9 date off by one against a reader expecting the calendar date of the read |
| A6 | OKX `totalEq` contains `upl` (docs do not say so verbatim) | Sec 3 | oracle B's premise; the repo relies on it, the oracle asserts the field is used as is |

## Open Questions

1. **Priced through for a carried key (A1).** Recommendation: own last replayed day. Orchestrator to confirm before the plan names the field.
2. **`key_omissions` list in the backend PR (Sec 7).** Recommended addition so S3 has a payload source for dust, nonpositive, balance_error, nonfinite, flow_drop and native_unit; CONTEXT does not list it. Cost: one more additive list and one more sha-exclusion.
3. **`add-allocation.ts` strings and validation** follow G5, or stay? Recommended: follow, same denominator.
4. **A departed key ending on the curve's last day** (Pitfall 4) and **shared-account sources with no terminal** (Pitfall 5): which owner phase names them.
5. **Basis token for Binance live arm** (`wallet_only`): name it (true, harmless) or leave unnamed to keep the Binance key-set pin unchanged.
6. **Phase 301 coordination:** who edits `anchor_basis_for` if 301 changes the Bybit live arm.

## Security Domain

`security_enforcement` is absent in `.planning/config.json`, so it applies.

| ASVS | Applies | Control |
|------|---------|---------|
| V4 Access control | yes | terminals and `key_inputs` are owner-SELECT rows (`allocator_equity_derived`); the TS reader keeps only key ids the owner holds (pattern of `readFailingKeyExits`, T-186-18) |
| V5 Input validation | yes | worker-written JSONB is untrusted: closed `basis` set, strict ISO days, finite numbers; malformed entries dropped with a counts-only log; the compose-side reader of `key_inputs` never raises on a label |
| V7 Logging | yes | no USD, key id, day or venue text in a log or raise (T-115-05); the new raise carries counts only |
| V8 Data protection | yes | no credential or account number enters `key_terminals`; `credit` is a venue-reported balance field in an owner-scoped, service-written row |
| V2/V3/V6 | no | no auth, session or crypto change |

Threat patterns: tampered JSONB (a negative or non-finite `level_usd`) reaching S2 (drop the entry, count it); an id the owner does not hold (drop); a venue error string reaching a label (basis is a closed token, never venue text).

## Sources

### Primary (HIGH)
- Code read this session: `allocator_equity_compose.py` (1-130, 380-1213), `allocator_equity_derive.py` (1300-1345, 1443-1900, 2708-2870, 404-456), `job_worker.py` (933-1060, 8618-8750, 10255-10330, 11376-11440, 12880-13260, 13440-13505, 20395-20520, 20840-20960, 21210-21470, 22100-22420), `exchange.py` (4222-4610), `equity_reconstruction.py` (831-1236), `nav_marks.py` (40-380), `allocator_positions.py` (491-502, 895-1480), `mt5_client.py` (1300-1380, 3112-3125), TS: `queries.ts` (3086-3260, 4285-4660, 5100-5330, 5566-5600), `GlancePanel.tsx`, `book-figures.ts`, `dust.ts`, `AllocatorExchangeManager.tsx` (335-380, 735-885).
- Tests read: `test_allocator_equity_writer_basis.py` (1380-1625), `test_nav_marks_compose_roundtrip.py` (1-545), `test_allocator_positions_non_ccxt.py` (590-1075).
- Probe: `/private/tmp/claude-501/s/552213121432/scratchpad/probe/` (scratch, not in the repo): 399 composes, 0 mismatches.
- Planning inputs: 289-CONTEXT, 289-UI-SPEC, REQUIREMENTS, ROADMAP Phase 289, 287-FINDINGS, 287-BASE03.

### Secondary (MEDIUM, cited)
- https://www.okx.com/docs-v5/en/#trading-account-rest-api-get-balance (fetched this session, offset 100000).
- https://www.metatrader5.com/en/terminal/help/trading/report (fetched this session).
- https://bybit-exchange.github.io/docs/v5/account/wallet-balance and https://www.mql5.com/en/docs/constants/environment_state/accountinformation (via 287-BASE03, fetched 2026-12-20).

### Tertiary
- Web search result summary on MT5 equity (consistent with the report page; not relied on).

## Metadata

**Confidence breakdown:**
- Backend compose and terminals: HIGH (read plus a 399-compose probe).
- Venue x arm table: HIGH for OKX, Bybit, MT5, MEDIUM for Deribit, Binance, sFOX (not fully read).
- Test pin list: HIGH for the five named; a final `grep` for other exact-dict pins is a Wave 0 task.
- UI half: MEDIUM (grep and reading, nothing run, `node_modules` absent).
- PROD key-list disagreement: relies on CONTEXT's 2026-12-20 re-measure.

**Research date:** 2026-12-20
**Valid until:** about 7 days, or the next merge touching `job_worker.py`, `equity_reconstruction.py` or `exchange.py` (Phases 300 and 301 are in flight).

