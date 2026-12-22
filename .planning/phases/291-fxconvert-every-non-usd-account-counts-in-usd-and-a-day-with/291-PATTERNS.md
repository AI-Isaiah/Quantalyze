# Phase 291: FXCONVERT - Pattern Map

**Mapped:** 2026-12-21
**Files analyzed:** 27 new or modified (PR split per CONTEXT A-3 / RESEARCH Q8)
**Analogs found:** 25 / 27 (all analog paths are git-tracked source in this worktree; 289 UI files are cited from branch `phase-289-bookaum`)

Line numbers are from this worktree at map time. RESEARCH says cite by symbol because lines drift; the symbol is given first.

## File Classification

| New/Modified File | PR | Role | Data Flow | Closest Analog | Match |
|---|---|---|---|---|---|
| `analytics-service/services/native_price_sources.py` (new) | A | service (registry leaf) | request-response (loader per unit) | `services/native_to_usd.py::UsdSeriesConverter` (injected loader) + `services/fx_rates.py::read_eur_rates` | role-match |
| `analytics-service/services/native_to_usd.py` (mod: param rename, `price_live_balance_stamped`, converter guard) | A | utility (pure converter) | transform | itself (`price_live_balance`) | exact |
| `analytics-service/services/closed_sets.py` (mod: `EUR_PEGGED`) | A | config (closed set) | transform | `closed_sets.py::STABLECOINS` | exact |
| `analytics-service/services/allocator_positions.py::_fetch_spot_rows` (mod, FX-03) | A | service | batch / CRUD (poll to rows) | itself (ticker loop, `price_gap` branch) | exact |
| `analytics-service/services/equity_reconstruction.py::_price_wallet_totals` (mod) | A | service | transform | same function, ticker path | exact |
| `analytics-service/services/job_worker.py::_resolve_ccxt_flow_price_index` (mod) | A | service | batch | same function | exact |
| `analytics-service/services/exchange.py::fetch_bybit_anchor_with_btc` (optional EUR reader, R-4) | A | service | request-response | same function's `btc_close_reader` | exact |
| `analytics-service/services/unit_switch_series.py` (mod: BTC-only guard) | A | service | transform | `unit_switch.py::PRICED_SWITCH_COINS` gate | role-match |
| `analytics-service/services/allocator_equity_compose.py` (mod: `NativeKeyInputs.native_unit`, `input` token) | A (writer of token) / B | service | transform | itself (entry build near `unpriced_native` loop) | exact |
| `analytics-service/services/account_unit.py` (mod: EUR floors row) | B held | config | transform | `_NATIVE_FLOORS["BTC"]` | exact |
| `analytics-service/services/job_worker.py` (mod: registry routing, strategy-mode gate, anchor, flows, marks) | B held | service | event-driven (job) | the BTC branches it replaces (`_BTC_PRICED_UNIT` sites) | exact |
| `analytics-service/services/nav_marks.py` (mod: `PRICED_NATIVE_UNITS`, `price_day`) | B held | service | CRUD | itself (`PRICED_NATIVE_UNIT`) | exact |
| `analytics-service/services/allocator_positions.py::_fetch_mt5_account_rows` (mod `if unit.native:` block) | B held | service | request-response | itself (BTC valuation) | exact |
| `src/lib/factsheet/native-to-usd.ts` (type rename, non-BTC returns `[]`) | A | utility (TS twin) | transform | itself | exact |
| `src/lib/queries.ts::readUnpricedNativeAccounts` + `UnpricedNativeAccount` (`input`) | A | service/reader | transform | itself | exact |
| `src/lib/degrade-warnings.ts` (add `A-WAIT-FIXING`, `allocation.unpriced-history-eur`, S1 entries; delete `allocation.unpriced-dated`) | A / UI | config (copy registry) | transform | the shipped `allocation.unpriced-*` entries | exact |
| `src/lib/fx-carry.ts` (new TS constant pinned to `FX_MAX_CARRY_DAYS`) | A | utility | transform | `DUST_NAV_FLOOR_USD` in `aum-breakdown.ts` + its raw-read pin test (289 branch) | exact |
| `src/lib/aum-breakdown.ts` (`KeyTerminal` optional native fields) | B / UI | utility (reader) | transform | `readKeyTerminals` (289 branch) | exact |
| `GlancePanel.tsx::AumRow` (S1 incomplete line) | UI | component | request-response | `AumRow` (289 branch) | exact |
| `AumByStrategyTable.tsx::keyLine2` (S2 native segment) | UI | component | request-response | `keyLine2` (289 branch) | exact |
| `HoldingsTable.tsx` (euro value basis), `departed-history.ts`, `AllocatorExchangeManager.tsx` copy | A / B | component | request-response | `nativeValueBasis` in `HoldingsTable.tsx` (post-292) | role-match |
| `analytics-service/tests/test_native_price_sources.py`, `test_native_price_census.py`, `test_fx03_eur_valuation.py` (new) | A | test | n/a | `tests/test_derive_allocator_equity_job.py` (`reader.assert_not_awaited`), `tests/fx_fakes.py::FakeFxStore` | role-match |
| `analytics-service/tests/fixtures/native_to_usd_oracle.json` (+ EUR cases) | A | test fixture | n/a | itself (14 BTC cases) | exact |
| Rewritten refusal tests (RESEARCH Q7 table) | A/B | test | n/a | the tests named there | exact |
| Migration | none | | | none expected (CHECKs are shape-only, RESEARCH Q7) | |
| `src/__tests__/degrade-warning-scan.test.ts` (census move), reflow e2e fixture | UI | test | n/a | itself | exact |
| EUR key-mode derive tests, SC-3 hole tests | B | test | n/a | `tests/test_allocator_equity_native_unpriced.py` | role-match |

## Pattern Assignments

### `analytics-service/services/native_to_usd.py` (utility, transform) - converter stays; only the price argument is renamed

**Analog: itself.** The honesty rule EUR rides on is unchanged; do NOT edit bodies (PR-A byte-identical claim, RESEARCH Q1).

**Core rule** (`convert_native_returns_to_usd`, lines ~107-151) - the dense EUR series satisfies it with no change:
```python
        # Every calendar day in [prev, cur] must hold a usable close: both
        # endpoints are closes and no day between them is missing.
        covered = True
        d = prev
        while d <= cur:
            if d not in closes:
                covered = False
                break
            d += day
        if not covered:
            continue
        dates.append(cur)
        values.append((1.0 + float(r)) * (closes[cur] / closes[prev]) - 1.0)
```

**Live balance, copy for `price_live_balance_stamped`** (`price_live_balance`, lines ~213-245): exact-day lookup, `None` otherwise, never an older close:
```python
    if unit is None or btc_closes is None:
        return None
    ...
    day = latest_completed_close_day(now)
    close = _usable_closes(btc_closes).get(day)
    if close is None:
        return None
    return amount * close, day
```
New twin returns `PricedBalance(usd, day, rate, rate_day)`; for BTC `rate_day == day`, so `(usd, day)` agree with the old function (a table test pins it). `rate_day` for EUR comes from `UnitPrices.stamp_day` (the fixing date), because a float series drops `FxRate.fixing_date`.

**Guard for `UsdSeriesConverter`** (lines ~270-331): today it prices any unit in `units_by_id` with one loader. Add a `unit="BTC"` constructor default and drop-and-name a series whose unit differs, using the existing drop idiom:
```python
            converted = convert_native_returns_to_usd(series, unit, closes)
            if converted.empty:
                dropped.append(sid)
                continue
            out[sid] = converted
        if dropped:
            logger.warning(
                "native -> USD conversion left %d strategy series empty (%s); "
                "dropped from the blend: %s", ...
```
Also fix the stale comment at ~lines 76-77 (no `data_quality_flags.native_unit` CHECK exists).

---

### `analytics-service/services/native_price_sources.py` (new; registry leaf)

**Analog:** `UsdSeriesConverter.__init__` takes `load_closes: Callable[[], Awaitable[pd.Series | None]]` ("passed in, not imported, so this module stays free of I/O"). Mirror that: unit code to async loader, injected. Series build from the dense reader (`fx_rates.py::read_eur_rates`, lines ~472-491):
```python
async def read_eur_rates(first_day: date, last_day: date) -> dict[date, FxRate | None]:
    """... Dense: one key per calendar day, and every ``None`` is ``FX_RATE_MISSING``. ...
    The carry lives only here and in ``rate_for_day``, never in a stored row or a converter."""
    if last_day < first_day:
        raise ValueError("read_eur_rates: last_day is before first_day")
    fixings = await read_eur_fixings(
        since=first_day - timedelta(days=FX_MAX_CARRY_DAYS), until=last_day
    )
    span = (last_day - first_day).days
    return rates_for_days(...)
```
Build per RESEARCH Q1: `{Timestamp(d): r.rate for d, r in dense.items() if r is not None}` plus `stamp_day` from `r.fixing_date`. Failed reads must raise (`FxFixingsReadError`, `BtcClosesReadError`); never turn them into "no fixings" (RESEARCH Pitfall 7, and `read_eur_fixings` docstring). Guard `last_day < first_day` (it raises `ValueError`). Typing: frozen dataclass plus `Final`, mypy strict from `analytics-service/`.

---

### `analytics-service/services/closed_sets.py` (config) - `EUR_PEGGED`

**Analog:** `STABLECOINS` (line ~291):
```python
STABLECOINS: frozenset[str] = frozenset(
    {"USDT", "USDC", "DAI", "BUSD", "TUSD", "FDUSD", "USD"}
)
```
Add `EUR_PEGGED: frozenset[str] = frozenset({"EUR", "EURC", "EURI"})` beside it. `is_stable_value` stays untouched; EURR is NOT added (P-13).

---

### `allocator_positions.py::_fetch_spot_rows` (FX-03 holdings, PR-A)

**Analog: itself** (lines ~750-838). Today: ticker request skips only stable assets; unusable ticker gives a named gap.

**Ticker skip + gap pattern to extend** (lines 750-753, 796-812):
```python
    need_tickers = [
        f"{asset}/USDT" for asset in non_zero
        if not is_stable_value(asset)
    ]
    ...
        price_gap = False
        if is_stable_value(asset):
            mark_price = 1.0
        else:
            t = tickers.get(f"{asset}/USDT") or {}
            usable = usable_price(t.get("last"))
            if usable is None:
                # D-02: a gap, never a measured $0. 0.0 is the stored encoding only
                # because the columns are NOT NULL; ``price_gap`` is what tells it
                # apart from a real zero ...
                mark_price = 0.0
                price_gap = True
            else:
                mark_price = usable
```
Change: add `and asset not in EUR_PEGGED` to `need_tickers`; add a branch `elif asset in EUR_PEGGED:` that takes `rate = read_eur_rates(day, day)[day]` for `latest_completed_close_day(now)`; `None` keeps `price_gap = True`, mark 0.0 (never 1.0); `FxFixingsReadError` raises `AllocatorHoldingsSyncTransientError` with a copy of at most 60 chars. Stamp `raw_payload["price_basis"] = {unit, rate, fixing_day}`. Row dict (`spot_row`, lines 818-838) and `_cap_raw_payload` stay as they are. Read the EUR rate ONCE per poll, not per asset.

**Transient raise idiom** (`_fetch_mt5_account_rows`, ~lines 1406-1428; copy for the EUR rates read):
```python
        try:
            closes = await read_btc_closes()
        except BtcClosesReadError as exc:
            if _must_reach_handler_unwrapped(exc):
                raise
            logger.warning(...)
            raise AllocatorHoldingsSyncTransientError(
                MT5_BTC_CLOSES_UNREADABLE_NOTE
            ) from exc
```
**Test:** `tests/test_fx03_eur_valuation.py::test_spot_eur_pegged_balance_is_valued_at_the_ecb_rate` (RESEARCH Q3: mock exchange with EURC 1000, EUR 500, EURI 200, USDT 10; ticker EURC/USDT 1.05; patched rate 1.0842; assert marks 1.0842, `fetch_tickers` never asked for a EUR symbol). Companion arms: no rate gives `price_gap` True and never 1.0; read failure raises the transient error. PROOF-01: the neuter replaces the gap with 1.0 and must go RED.

---

### `allocator_positions.py::_fetch_mt5_account_rows` (PR-B held)

**Analog: itself**, block `if unit.native:` (lines ~1404-1440, quoted above). It has NO BTC-code check: this is the most direct mis-pricing site once EUR gets floors. Route through the registry: `load_unit_prices(unit.code, ...)`, `price_live_balance_stamped`, EUR twin of `MT5_NATIVE_UNPRICED_NOTE` (~line 165, 60-char pin) and `MT5_BTC_CLOSES_UNREADABLE_NOTE` (~195). Do NOT edit the skip line 1286 (292's branch edits it; EUR passes it as `unit.native`). `MT5_PAR_VALUED_CODES` stays exactly {USDT, USDC}.

---

### `analytics-service/services/account_unit.py` (config, PR-B held)

**Analog:** `_NATIVE_FLOORS` (lines ~50-61):
```python
# Native-unit rows, keyed by upper-case currency code. Exactly one so far.
_NATIVE_FLOORS: dict[str, UnitFloors] = {
    "BTC": UnitFloors(dust_nav=1e-7, material_equity=0.0001, residual_abs_tol=1e-6),
}
```
Add `"EUR": UnitFloors(dust_nav=100.0, material_equity=100.0, residual_abs_tol=1.00)` (A-1 founder-default, to be confirmed), update the "Exactly one so far" comment with a dated note. Rewrite `tests/test_account_unit.py:89` (drop `"EUR"` from the parametrize; add an EUR-floors test). Adding the row removes the `AccountCurrencyUnsupported` refusal, so every key-mode consumer must route through the registry in the same PR (RESEARCH sites 2-9).

---

### `analytics-service/services/job_worker.py` (PR-B held; strategy-mode gate is the critical new arm)

**Analog: the BTC branches themselves**, sites per RESEARCH Q1 table (rows 2-9): `_BTC_PRICED_UNIT` (~544) and gates at ~8918-8947, 10563, 11317, 11352, 13582-13590; `_persist_account_unit` ~10549-10580; flows ~11598-11617; `_convert_native_key_to_usd` ~6369.

**Gate idiom to replace** (each site): `unit.code == _BTC_PRICED_UNIT` becomes `price_source_for(unit.code)`; `_btc_closes` becomes `_unit_prices`; `except BtcClosesReadError` becomes `except PRICE_READ_ERRORS` with the same transient FAILED result and an EUR twin of `_MT5_BTC_CLOSES_UNREADABLE_MESSAGE` (~line 518; also add to the classifier census at `tests/test_mt5_derive_branch.py:2640-2660`).

**Strategy-mode gate (new, A-2; the `except AccountCurrencyUnsupported` arm at ~11203-11240 stops firing once EUR has floors):** add after classification, reusing that arm's `_stamp_strategy_analytics_failed("Returns in {code} are not supported yet, so no metric is computed.")` and `DispatchResult(... error_kind="permanent")`:
`if not is_key_mode and _mt5_unit.native and _mt5_unit.code != _BTC_PRICED_UNIT:`. **The RED test is the existing, unchanged** `tests/test_mt5_derive_branch.py:2475-2490` `[EUR]` param.

**EUR live balance stamp:** `api_keys.account_balance_usdt_close_date` takes `rate_day` (the fixing date) for EUR and `day` for BTC. `api_key_nav_marks.price_day` stores the same (no CHECK ties it to `mark_day`, `baseline.sql:14634`).

**Flows:** keep `_own_close` / `_prior_close` lookups, reading the dense `UnitPrices.series`; a flow on a day with no rate is not persisted and its day lands in `unpriced_days`.

---

### `analytics-service/services/nav_marks.py` (PR-B held)

**Analog: itself** (`PRICED_NATIVE_UNIT = "BTC"`, the `native_unit != PRICED_NATIVE_UNIT` refusal returning `"native_unit"`, lines ~80, 306, 334, 344). Replace with `PRICED_NATIVE_UNITS` from the registry; `build_mark_read(..., unit_prices=)`; `price_day = rate_day`. Add one clause to the docstring at lines 30-32 (the mark day equals the close day only for BTC). Rewrite `tests/test_nav_marks_reads.py:168-172` and `:364` (EUR priced, GBP refused) and `tests/test_nav_marks_writer.py:401` (pin the registry key set, not `== _BTC_PRICED_UNIT`).

---

### `analytics-service/services/allocator_equity_compose.py` (token writer, no new mechanism)

**Analog: itself.** T1 / I2 / NULL-anchor mechanisms are unit-agnostic; only an `input` token is new.

**`NativeKeyInputs`** (lines ~129-143): add `native_unit: str | None = None` LAST (additive, so positional constructions still work). Existing shape:
```python
class NativeKeyInputs(NamedTuple):
    priced_through: str | None
    unpriced_close_day: str | None
    unpriced_days: tuple[str, ...] = ()
    segment_terminals: tuple[tuple[str, float], ...] = ()
```
**Entry build** (lines ~1200-1232): entries are `{"api_key_id": k, "day": ...}`, optionally `reason`, `hole_days`. Add `entry["input"] = PRICE_INPUT_BY_UNIT[unit]` ONLY when the input is not `btc_close` (R-3, so BTC payloads stay byte-identical); an absent `native_unit` writes nothing (Phase 256 OKX unit-switch keys and Bybit 301 keys have none, and a BTC close is what is missing).
```python
            entry = {"api_key_id": k, "day": unpriced_close_day.get(k)}
            if entry["day"] is None:
                entry["reason"] = "day_unknown"
        ...
        if k in interior_hole_days:
            entry = entry or {"api_key_id": k, "day": None}
            entry["hole_days"] = interior_hole_days[k]
```
Closed token set lives in the compose/registry module; the TS reader names it. **Tests:** `tests/test_allocator_equity_native_unpriced.py` (BTC cases stay green; add EUR via a direct `compose_allocator_equity` call with the token; hole test: `hole_days`, `is_trustworthy` True, no `DROPPED_KEY`, never a rebuilding-class degrade reason; the other keys' per-day levels byte-equal with and without the hole). Mixed-book oracle by hand: `100000 + 60000 + 54000 = 214000`.

---

### `src/lib/queries.ts::readUnpricedNativeAccounts` (reader, PR-A)

**Analog: itself** (lines ~4300-4425). Add `input` to `UnpricedNativeAccount` on `dated` and `history`; read it from the entry in `classifyUnpricedEntry`, as a closed set (absent reads `btc_close`; a token outside the set keeps the S2 row, yields no per-input sentence and logs by name, UI-SPEC OI-6).

**Current type and classifier to extend:**
```ts
export type UnpricedNativeAccount = { apiKeyId: string; label: string } & (
  | { kind: "dated"; day: string }
  | { kind: "whole"; day: null }
  | { kind: "history"; day: null; holeDays: number }
);

function classifyUnpricedEntry(entry: Record<string, unknown>): UnpricedFact {
  const { day, reason, hole_days: holeDays } = entry;
  if (isCalendarDay(day)) return { kind: "dated", day };
  if (reason === "day_unknown") return { kind: "whole" };
  ...
}
```
Keep `strongerUnpricedFact` (dated beats whole beats history) and the counts-only Sentry log (`captureToSentry(..., { tags: { op: "readUnpricedNativeAccounts" }, level: "warning" })`): no key id, label, day or amount in the log. A key has exactly one native unit, so one input per key.

---

### `src/lib/degrade-warnings.ts` (copy registry)

**Analog: the shipped `allocation.unpriced-*` entries** (lines ~515-600). Entry shape: `{ id, surface: "my-allocation", class: "degrade", scope, action, text: (a) => DegradeSegment[] }`, `text` returns an array ending in `{ action: "A-WAIT-CLOSE" }`.
```ts
  {
    id: "allocation.unpriced-history",
    surface: "my-allocation",
    class: "degrade",
    scope: "key",
    action: "A-WAIT-CLOSE",
    text: (a: { items: ReadonlyArray<{ label: string; holeDays: number }> }): DegradeSegment[] => {
      const out: DegradeSegment[] = ["The equity history leaves out "];
      a.items.forEach((item, i) => {
        if (i > 0) out.push(i === a.items.length - 1 ? " and " : ", ");
        out.push({ label: item.label }, ` on ${item.holeDays} ${item.holeDays === 1 ? "day" : "days"}`);
      });
      ...
      out.push(`: no BTC close is stored for ...`, { action: "A-WAIT-CLOSE" });
      return out;
    },
  },
```
Add: `A-WAIT-FIXING` action (every EUR sentence ends on it; `A-WAIT-CLOSE` stays verbatim and ends only BTC sentences), `allocation.unpriced-history-eur` (EUR twin), `allocation.aum.incomplete` and `allocation.aum.incomplete-btc` (S1, grouped by (input, day), EUR first, R-1). Delete `allocation.unpriced-dated` and the dated arm of `UnpricedAccountNote` (G8) in PR-UI, with the RED test on the old sentence first. `{N}` in the EUR sentence is the TS carry constant. Copy text exactly from 291-UI-SPEC / 288 UI-SPEC; do not retype or paraphrase. `src/__tests__/degrade-warning-scan.test.ts` moves its id census with every add/delete. The label idiom is `labelSegments(a.labels)`; `formatCloseDay(day)` formats days.

---

### `src/lib/fx-carry.ts` (new; name free)

**Analog:** `DUST_NAV_FLOOR_USD` in `aum-breakdown.ts` (289 branch, `git show phase-289-bookaum:src/lib/aum-breakdown.ts`, ~line 66):
```ts
/** ... Mirrors Python's `USD_FLOORS.dust_nav` (`account_unit.py`); `aum-breakdown-literal-pin.test.ts`
 *  reads that file raw and fails when the two differ. ... */
export const DUST_NAV_FLOOR_USD = 100;
```
Copy the pattern: `export const FX_MAX_CARRY_DAYS = 4;` plus a pin test (modelled on `src/__tests__/aum-breakdown-literal-pin.test.ts` on the 289 branch) that reads `analytics-service/services/fx_rates.py` raw and fails when `FX_MAX_CARRY_DAYS: Final = 4` differs. Never retype 4 in copy.

---

### `src/lib/aum-breakdown.ts` `KeyTerminal` + `readKeyTerminals` (289 branch; PR-UI/PR-B)

**Analog:** `git show phase-289-bookaum:src/lib/aum-breakdown.ts` lines ~71-160. The list is `null` if ANY entry is unreadable (BAUM-03), so the four native fields (native level, unit, USD-per-unit rate, the rate's own date) must be OPTIONAL and parsed leniently: an absent or partly-present set reads as the 289 form and must not null the list.
```ts
export type KeyTerminal = {
  apiKeyId: string; levelUsd: number; pricedThrough: string;
  readingDay: string | null; basis: AumBasis | null;
};
...
    if (typeof id !== "string" || !owned.has(id)) continue;
    if (typeof level !== "number" || !Number.isFinite(level)) continue;
    if (!isCalendarDay(pricedThrough)) continue;
```
Counts-only error report (`console.error` + `captureToSentry(..., { tags: { op: "readKeyTerminals" } })`) stays.

---

### `GlancePanel.tsx::AumRow` and `AumByStrategyTable.tsx::keyLine2` (PR-UI; 289 branch, built after 289's UI merges)

**Analogs:** `git show "phase-289-bookaum:src/app/(dashboard)/allocations/components/GlancePanel.tsx"` lines ~125-205 and `.../AumByStrategyTable.tsx` lines ~64-66, 228.

`AumRow` grid and the line `<p>` pattern to copy for the amber incomplete line (add after `line`, extend `aria-describedby` to the stamp id and the incomplete line's id; `GlancePanelProps` gains the unpriced list):
```tsx
<div data-testid="glance-aum-row"
  className="grid grid-cols-1 gap-y-1 border-b border-border px-4 py-3 @lg:grid-cols-[1fr_auto]">
  ...
  <p data-testid="glance-aum" aria-describedby={stamp !== "" ? stampId : undefined} ...>
  {line !== null && (
    <p data-testid={aum === null ? "glance-aum-caption" : "glance-aum-line"}
       className="text-caption text-text-secondary @lg:col-span-2">{line}</p>
  )}
```
`keyLine2(key: KeyLineSource, feeds)` with `KeyLineSource = { id; exchange; account_currency? }` builds `[venueLabel(key.exchange), unit, "feeds ..."]` joined by ` · `; extend with the native segment (`{€amount} at 1 EUR = {rate} USD, ECB fixing of {day}` / BTC form). The `not priced` row already reaches a EUR dated entry with no code change (`buildStrategyRows` over every `kind === "dated"` entry). Gate: if 289's UI has not merged when PR-UI's wave comes, the plan stops and the phase reports `gaps_found` on SC-3's headline half. Never write in `/Users/<user>/claude-projects/quantalyze-289`; never duplicate these files into main.

---

### `src/lib/factsheet/native-to-usd.ts` (TS twin, PR-A)

**Analog: itself** (lines ~47-58): signature `(series, unit, btc: Pick<BtcCloses,"prices"|"dropped"> | null)`. Rename the third parameter's type to `UnitPrices` (same shape); strategy callers (`queries.ts` ~2506/6443/6558, `fetch-and-build-payload.ts`, `usd-view.ts`, `resolve-series.ts`, scenario-share, `api/strategies/[id]/returns`) keep passing BTC and add `unit === "BTC"` routing so any other unit returns `[]`, never priced at BTC. Both runtimes read `tests/fixtures/native_to_usd_oracle.json` (`src/lib/factsheet/native-to-usd.test.ts:42`).

---

### `tests/fixtures/native_to_usd_oracle.json` + both runtime readers

**Analog: itself.** Case shape (copy exactly):
```json
{ "name": "distinct_account_and_btc_moves", "unit": "BTC",
  "closes": { "2026-02-02": 40000, "2026-02-03": 44000 }, "dropped": [],
  "series": [ { "date": "2026-02-02", "value": 0.0 }, { "date": "2026-02-03", "value": 0.25 } ],
  "expected": [{ "date": "2026-02-03", "value": 0.375 }],
  "arithmetic": "BTC NAV 2.0 -> 2.5 ... = 0.375." }
```
Add `"unit": "EUR"` cases with `closes` holding the dense, already-carried rates and hand-computed `expected` (never copied from either runtime): weekend carry (Fri 1.10 carried Sat/Sun, Mon 1.12, native return 0.01 gives `(1.01)(1.12/1.10) - 1 = 0.02836363636363659`), Good Friday to Easter Monday (Thursday's rate repeated through Monday, priced), a five-day gap (no entries, adjacent returns absent), orientation (EUR 100,000 at 1.08 is 108,000; inverse would be 92,592.59). The carry logic itself is Python-only (seed `FakeFxStore`, see below); the TS EUR reader is Phase 296.

---

### Tests: census, no-BTC-for-EUR, FX seeding

**No-BTC-read idiom** (`tests/test_derive_allocator_equity_job.py:3580-3600`, the test being REWRITTEN; the idiom stays):
```python
    reader = AsyncMock(return_value=_btc_closes_on((_CLOSE_DAY, 61950.00)))
    result, capture = await _derive_mt5_key(
        monkeypatch, account, deals=_canonical_deals(), closes_reader=reader
    )
    ...
    reader.assert_not_awaited()
```
The first test becomes "EUR priced with EUR rates, the BTC reader never awaited"; `test_key_mode_unsupported_currency_is_skipped_like_a_native_one` moves to GBP. Every rewrite keeps a non-priced code (GBP/ETH/XAU) refused. `tests/test_mt5_derive_branch.py:2475-2490` stays green UNCHANGED.

**Census test** (`tests/test_native_price_census.py`): scan `services/` and `routers/` source for `read_btc_closes(`, `UsdSeriesConverter(`, `price_live_balance(`, `_usable_closes(` and `classify_account_currency(` call sites against a checked-in allow-list by symbol (each entry names why it is BTC-only or registry-routed); an unlisted site fails. Callers to list include `mt5_read.py:216`, `job_worker.py:1029`, `scripts/mt5offset_dry_run.py:159`.

**FX data seeding:** `tests/fx_fakes.py::FakeFxStore` (line ~181) feeds `read_eur_rates` for carry tests.

**Conventions for every Python task:** pytest only from `analytics-service/`; CI mypy strict command run exactly from there; PROOF-01 neuter, see RED, restore from a byte backup, GREEN, recorded verbatim; `grep -a`; never `importlib.reload`.

## Shared Patterns

### A day without a price or rate is absent, never filled
**Source:** `native_to_usd.py` (`_usable_closes`, `price_live_balance`) and `fx_rates.py::rate_for_day`.
**Apply to:** every new loader and consumer. A carry exists only in the rate reader, never in a converter or stored row. `FX_RATE_MISSING` (`None`) is a named gap; a failed read raises, it is never an empty "no fixings".

### Named gaps, never silent, never $1, never "rebuilding"
**Source:** `allocator_positions.py` `price_gap` branch (D-02); compose `unpriced_native_keys` / `native_unpriced` reasons.
**Apply to:** FX-03 spot rows, flow index (a day with no rate is left out so `ccxt_rows_to_dated_flows` refuses by name, `ccxt_flows.py:276-292`), FX-06 payload entries.

### Venue fields already in USD are never converted (P-3)
**Source:** `exchange.py::fetch_account_equity_and_upnl_usd` (`totalEq` straight from `row.get("totalEq")`, ~4554-4620); Bybit `totalEquity`.
**Apply to:** the OKX no-double-conversion oracle (spy: `read_eur_rates` never awaited; anchor equals `totalEq` exactly). The Bybit UTA mark cross-check (`_read_bybit_uta_mark`, `_price_wallet_totals` at ~`:1076`) stays on venue tickers (R-4); only the derive anchor may gain EUR (A-5).

### Python/TS parity on one JSON oracle (D-23) and by-symbol pins
**Source:** `native_to_usd_oracle.json`; `aum-breakdown-literal-pin.test.ts` (289 branch).
**Apply to:** EUR cases, the TS carry constant.

### Counts-only error reporting
**Source:** `readUnpricedNativeAccounts` and `readKeyTerminals` (`console.error` + `captureToSentry`, no id, label, day or amount).
**Apply to:** the new `input` reader and the native terminal fields.

### Planning-hygiene and ship rules
No `.planning` changes on ship branches; CHANGELOG entry plus VERSION per ship; delete closed `TODOS.md` entries in the same PR; PR-B opened with CI green bound to head SHA, hold stated in the body (P-12). Merge order PR-A, PR-UI, PR-B (R-8).

## No Analog Found

| File | Role | Data Flow | Reason |
|---|---|---|---|
| `native_price_sources.py` registry (`UnitPrices`, `PRICE_INPUT_BY_UNIT`, `PRICE_READ_ERRORS`) | service | request-response | No unit-to-loader registry exists; assemble from `UsdSeriesConverter`'s injected-loader idiom and `read_eur_rates`. Use RESEARCH Q1 sketch. |
| Native terminal fields on `key_inputs` / `key_terminals` (R-2, `native_terminal` object `{unit, level_native, rate_usd, rate_day}`) | service | transform | No native-amount field travels in the compose today. Use RESEARCH Q5 (copied onto the terminal only if `abs(level_usd - level_native x rate_usd) <= tolerance`). Held PR-B. |

## Metadata

**Analog search scope:** `analytics-service/services/`, `analytics-service/tests/`, `src/lib/`, `src/app/(dashboard)/allocations/components/` (main), and `phase-289-bookaum` via `git show`.
**Files scanned:** about 20 (targeted reads, plus RESEARCH Q1-Q8 call-site tables, which are the authority for job_worker line numbers that were not re-read here).
**Not re-measured here:** job_worker, nav_marks, equity_reconstruction, exchange.py and ccxt_flows line numbers are taken from RESEARCH (measured 2026-12-21); the planner re-runs the census (CONTEXT mandate).
**Pattern extraction date:** 2026-12-21
