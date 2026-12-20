# Phase 292: KEYHOLDINGS - Pattern Map

**Mapped:** 2026-12-20
**Mapped at:** worktree `/Users/helios-mammut/claude-projects/quantalyze-292`, HEAD `6f3a30d48`. Cite code by symbol: line numbers drift.
**Files analyzed:** 35 (9 new, 26 modified; test files counted)
**Analogs found:** 35 / 35 (every analog path verified git-TRACKED with `git ls-files`)

Scope source: `292-CONTEXT.md` (including "Resolved after UI research" and "After phase research", which SUPERSEDE every earlier line), `292-RESEARCH.md`, `292-UI-SPEC.md`. Where RESEARCH or UI-SPEC still carry an open question that CONTEXT's last section has ruled, CONTEXT wins and this map follows it. Rulings carried (do not re-open in plans):

- Filter at the source in `derivePhase07Fields`; departed rows in a separate payload field; the shipped toggle kept (label, `keyNeedsAttention` filter, default ON).
- `historyGate` stays byte-identical and also reads the departed-rows field.
- Reader supersession of a live key by a newer departed sibling on one account is ROUTED to Phase 295 (KEY-04), latent on PROD, recorded as a limit in the plan and reported. No test asserts the wrong outcome as desired. Nothing is added to the reader for it.
- A live key absent from `apiKeys` takes the shipped `apiKeyLabelById` fallback; the fail-loud `HoldingsIdentityError` path is unchanged.
- 155.2 classification: PR-A (FX-04) NOT held; PR-B (FX-05) HELD; PR-C (EXPO-04 + EXPO-01) HELD under CONTEXT's test (one PROD book has departed rows and live MT5 rows), reported to the coordinator who may rule the narrower reading; the Capital plan is HELD and ordered after 289's backend PR.

## File Classification

### Python (PR-A FX-04, merge normally; PR-B FX-05, held)

| New/Modified File | Role | Data Flow | Closest Analog | Match Quality |
|---|---|---|---|---|
| `analytics-service/services/positions.py` `_normalize_ccxt_position` (+ `market` seam, OKX inverse branch, new `OkxPositionReadRefused`) | service (normalizer) | transform | `_bybit_inverse_position` + `BybitPositionReadRefused` + `_normalize_deribit_position` (same file) | exact (same rule, other venue) |
| `analytics-service/services/positions.py` `fetch_positions` (pass `exchange.markets`) | service | request-response | `fetch_positions` itself; `_fetch_positions_bybit` passes `bybit_category` the same way | exact |
| `analytics-service/services/positions.py` `persist_position_snapshots` (column allow-list) | service | CRUD (upsert) | itself | exact |
| `analytics-service/services/allocator_positions.py` `_fetch_derivative_rows` (write `quantity_unit`) | service | transform | `_fetch_mt5_account_rows` native arm (`row["quantity_unit"] = unit.code`) | role-match |
| `analytics-service/services/allocator_positions.py` `_fetch_spot_rows` (OKX unit) | service | transform | same MT5 write; `_HOLDING_SYMBOL_RE` guard idiom | role-match |
| `analytics-service/services/allocator_positions.py` `_fetch_mt5_account_rows` + `MT5_PAR_VALUED_CODES` (FX-05, held) | service | request-response | `MT5_NON_USD_NOTE` gate and the USD row build (same function) | exact |
| `analytics-service/tests/test_okx_inverse_positions.py` (new) or additions to `tests/test_positions.py` | test | transform | `TestBybitPositionCategories` inverse arms + `real_okx_parse_balance` | role-match |
| `analytics-service/tests/test_allocator_positions.py` (OKX spot unit arms) | test | transform | `test_okx_spot_rows_take_the_cash_balance` | exact |
| `analytics-service/tests/test_allocator_positions_non_ccxt.py` (split skip test; new 1:1 arm) | test | request-response | `test_mt5_poll_values_only_usd_so_every_other_code_stays_skipped` | exact |
| `analytics-service/tests/test_price_rule.py` (OKX inverse path census arm) | test | transform | `test_price_rule_derivative_keeps_venue_mark` | exact |

### TypeScript (PR-C held; Capital plan held, waits on 289)

| New/Modified File | Role | Data Flow | Closest Analog | Match Quality |
|---|---|---|---|---|
| `src/lib/holdings-supersession.ts` + `.test.ts` (new) | utility | transform | `src/lib/holdings-account-day.ts` + `.test.ts` | exact (sibling, wraps it) |
| `src/lib/queries.ts` `derivePhase07Fields` (+ trailing defaulted param, payload type, both return literals of `getMyAllocationDashboard`) | service (SSR derive) | transform | itself; `partialReads` / `accountByKey` params and `holdingsFingerprintRows` field are the precedent | exact |
| `src/lib/latest-holdings-per-key.ts` (`emptyReadKeyIds`, dashboard mode only) | service (reader) | request-response | itself: `opts.auditEvidence`, `partialReads` | exact |
| `src/lib/portfolio-exposure.ts` `fetchHoldings` (+ local `SERIES_KEY_COLUMNS`) | service | request-response | itself | exact |
| `src/app/(dashboard)/allocations/lib/key-exposure.ts` + `.test.ts` (new) | utility (pure builder) | transform | `lib/exposure-snapshot.ts` + `.test.ts` | exact |
| `src/app/(dashboard)/allocations/lib/exposure-snapshot.ts` (add `longShortOf`) | utility | transform | `ExposureByClass.tsx` inline long/short reduce | exact (move) |
| `src/app/(dashboard)/allocations/widgets/positions/ExposureByClass.tsx` (call `longShortOf`, output byte-identical) | component | render | itself | exact |
| `src/app/(dashboard)/allocations/widgets/positions/KeyExposureTable.tsx` + test (new) | component | render | `components/OpenPositionsTable.tsx` (table, `<tfoot>`) and `ExposureByClass.tsx` (cells) | role-match |
| `src/app/(dashboard)/allocations/ExposureSection.tsx` (new) | component | render | the inline `<section aria-label="Exposure">` in `HoldingsTabPanel.tsx` | exact |
| `src/app/(dashboard)/allocations/HoldingsTabPanel.tsx` | component | render | itself | exact |
| `src/app/(dashboard)/allocations/components/HoldingsTable.tsx` | component | render | itself (D-16 sites 1-2 and 4-5) | exact |
| `src/app/(dashboard)/allocations/components/OpenPositionsTable.tsx` | component | render | itself; `HoldingsTable` unit cell | exact |
| `src/app/(dashboard)/allocations/lib/history-gate.ts` | utility | transform | itself | exact |
| `src/app/(dashboard)/allocations/lib/live-holdings-summary.ts` (correct one false comment only) | utility | transform | itself | exact |
| Tests re-pinned or extended: `HoldingsTabPanel.exposure-agreement.test.tsx`, `queries.my-allocation.test.ts`, `queries.holdings-per-key.test.ts`, `portfolio-exposure.test.ts`, `latest-holdings-per-key.test.ts`, `HoldingsTable.strategy-rows.test.tsx`, `history-gate.test.ts`, `OpenPositionsTable.all-columns.test.tsx` | test | n/a | each file is its own analog | exact |

## Pattern Assignments

---

### `analytics-service/services/positions.py` `_normalize_ccxt_position` (service, transform)

**Analogs (same file):** `_bybit_inverse_position`, `BybitPositionReadRefused` with the static `BYBIT_*_REASON` constants, `_normalize_deribit_position`.

**Refusal-by-name pattern to copy for `OkxPositionReadRefused`:**
```python
class BybitPositionReadRefused(RuntimeError):
    """A Bybit position read that cannot be completed or priced, refused by name.

    The reason texts below are static on purpose: ``str(exc)`` can reach logs and the
    stored ``phase2_error_message``, so it carries no number and no venue text.
    """

BYBIT_UNPRICED_INVERSE_REASON = (
    "bybit position read refused: an inverse position has no usable mark price"
)
```
One class, static sentences, no USD magnitude and no venue text (T-115-05).

**Core inverse rule to copy** (`_bybit_inverse_position`): build from raw `info`, never ccxt's `notional` / `unrealizedPnl` (coin amounts under USD names); the mark must be usable or the row refuses; `None` P&L stays `None`, a reported 0 stays 0.0:
```python
raw_mark = info.get("markPrice")
if raw_mark is None or (isinstance(raw_mark, str) and not raw_mark.strip()):
    raise BybitPositionReadRefused(BYBIT_UNPRICED_INVERSE_REASON)
mark = usable_price(float(raw_mark))
if mark is None:
    raise BybitPositionReadRefused(BYBIT_UNPRICED_INVERSE_REASON)
...
coin_pnl = reported_pnl(info.get("unrealisedPnl"))
if coin_pnl is not None and not math.isfinite(coin_pnl):
    raise BybitPositionReadRefused(BYBIT_UNREADABLE_INVERSE_VALUE_REASON)
return {
    "symbol": str(info.get("symbol", "")),   # the venue's own id, not ccxt's "BTC/USD:BTC"
    "side": side,
    "size_base": size_base,                    # coin
    "size_usd": size_base * mark,
    "entry_price": entry_price,
    "mark_price": mark,
    "unrealized_pnl": coin_pnl * mark if coin_pnl is not None else None,
    "exchange": "bybit",
}
```
OKX differs only in the USD source: `size_usd = float(info["notionalUsd"])`, falling back to `contracts x contractSize` (doc: inverse notional is `sz x ctVal` in USD); `size_base` = `contracts x contractSize / mark` (a coin amount); symbol = `info["instId"]`; `quantity_unit` = `market["settle"]` only if it matches `^[A-Z]{2,10}$`.

**Dispatch point and seam** (current signature; add a `market` keyword beside `bybit_category`):
```python
def _normalize_ccxt_position(
    pos: dict[str, Any], exchange_name: str, *, bybit_category: str | None = None
) -> dict[str, Any] | None:
    if exchange_name == "deribit":
        return _normalize_deribit_position(pos)
    ...
    if exchange_name == "bybit" and bybit_category == "inverse":
        return _bybit_inverse_position(
            pos.get("info") or {}, side, float(pos.get("entryPrice") or 0)
        )
```
Insert the OKX branch at the same spot (after `side` is resolved, before the symbol strip). Fire it ONLY on `exchange_name == "okx"` and `info.instType in ("SWAP","FUTURES")` and `market["inverse"] is True`; never on a symbol pattern (OKX OPTION markets are also `inverse: True`). Existing hand-built OKX fixtures carry no `instType`, so they keep today's path (RESEARCH Pitfall 4); an `instType` SWAP/FUTURES position with no market raises `OkxPositionReadRefused`.

**Tail dict that stays for every other path.** The new `quantity_unit` key is added only when a unit exists, so other venues' dicts stay byte-identical:
```python
return {
    "symbol": symbol, "side": side, "size_base": size_base,
    "size_usd": float(pos.get("notional") or 0),
    "entry_price": float(pos.get("entryPrice") or 0),
    "mark_price": float(pos.get("markPrice") or 0),
    "unrealized_pnl": reported_pnl(pos.get("unrealizedPnl")),
    "exchange": exchange_name,
}
```
**Error handling.** `_normalize_ccxt_positions` keeps non-Deribit venues fail-loud ("a malformed Bybit/OKX row should still abort loudly"); do not swallow the OKX refusal there.

### `analytics-service/services/positions.py` `fetch_positions` (service, request-response)

Current OKX/Binance arm to extend:
```python
if exchange_name == "bybit":
    return await _fetch_positions_bybit(exchange)

# Binance and OKX both use the CCXT unified fetch_positions
raw_positions = await exchange.fetch_positions()
return _normalize_ccxt_positions(raw_positions, exchange_name)
```
Read `exchange.markets` only when it is a `Mapping` (an `AsyncMock` exchange has a non-Mapping `markets`, treated as absent) and thread it to `_normalize_ccxt_positions`, which looks up `markets.get(pos["symbol"])` per position. The `markets` read lives ONLY here, never in `_fetch_mt5_account_rows` (the MT5 module's `_SpecConstrainedClient` / `BANNED_INTERNALS` forbid any ccxt attribute there).

### `analytics-service/services/positions.py` `persist_position_snapshots` (service, CRUD)

The spread that must become an allow-list (RESEARCH Pitfall 3: `position_snapshots` has no `quantity_unit` column; PostgREST would reject the whole batch):
```python
rows = [
    {**snap, "strategy_id": strategy_id, "snapshot_date": snapshot_date}
    for snap in snapshots
]
...
supabase_client.table("position_snapshots").upsert(
    rows, on_conflict="strategy_id,snapshot_date,symbol,side",
).execute()
```
Project each snap to the eight existing columns (`symbol, side, size_base, size_usd, entry_price, mark_price, unrealized_pnl, exchange`) through a `POSITION_SNAPSHOT_COLUMNS` constant. Test analog: `TestPersistPositionSnapshots.test_upsert_called_with_correct_data` (reads `mock_table.upsert.call_args[0][0]`); add arms that a Binance row's payload is unchanged and a row carrying `quantity_unit` upserts without it.

---

### `analytics-service/services/allocator_positions.py` `_fetch_derivative_rows` and `_fetch_spot_rows` (service, transform)

**Analog for the unit write:** the single existing writer, in `_fetch_mt5_account_rows`:
```python
if native_close is not None:
    row["mark_price"] = native_close
    row["value_usd"] = equity_usd * native_close
    row["quantity_unit"] = unit.code
return ([row], non_positive_note)
```
**Derivative rows** (current literal in `_fetch_derivative_rows`; add `quantity_unit` only `if "quantity_unit" in s`, so Bybit, Binance and Deribit rows stay byte-identical):
```python
rows.append({
    "venue": exchange_name,
    "symbol": s["symbol"],
    "holding_type": "derivative",
    "side": s["side"],
    "quantity": qty,
    "value_usd": float(s.get("size_usd") or 0),
    "entry_price": entry,
    "mark_price": float(s.get("mark_price") or 0),
    "unrealized_pnl_usd": (
        float(pnl_raw) if (pnl_raw := s.get("unrealized_pnl")) is not None else None
    ),
    "cost_basis_usd": cost_basis,
    "raw_payload": _cap_raw_payload(s),
})
```
**Spot rows** (`_fetch_spot_rows`, `rows.append({... "symbol": asset ...})`): OKX only, `quantity_unit = asset` when it matches the DB CHECK `^[A-Z]{2,10}$`; otherwise write NO key (one bad row would fail the whole key's single upsert; never truncate). Own the pattern in one helper (for example `unit_code_or_none`) beside `_HOLDING_SYMBOL_RE`. The alphabet-guard idiom to copy (here the OKX helper returns None instead of raising):
```python
_HOLDING_SYMBOL_RE = re.compile(r"[A-Za-z0-9_-]+")
...
if not _HOLDING_SYMBOL_RE.fullmatch(symbol):
    raise AllocatorHoldingsSyncTransientError(MT5_MISSING_ACCOUNT_REF_NOTE)
```
`cost_basis_usd` stays `entry x |quantity|` for inverse rows (RESEARCH: no display reads it; say so in the PR).

### `analytics-service/services/allocator_positions.py` `_fetch_mt5_account_rows` (FX-05, HELD PR-B)

Current gate and its note constant:
```python
MT5_NON_USD_NOTE = (
    "MT5 account currency is {ccy} — USD conversion isn't supported yet, so "
    "this account was skipped."
)
...
if ccy != "USD" and not unit.native:
    ...
    return ([], MT5_NON_USD_NOTE.format(ccy=ccy))
```
Change: a named constant beside `MT5_NON_USD_NOTE`, `MT5_PAR_VALUED_CODES: Final[frozenset[str]] = frozenset({"USDT", "USDC"})`; condition becomes `ccy != "USD" and ccy not in MT5_PAR_VALUED_CODES and not unit.native`; after the USD row build add `if ccy in MT5_PAR_VALUED_CODES: row["quantity_unit"] = unit.code`. NEVER `USD_FAMILY` (EURR at $1, P-5). A plain USD row stays byte-identical (no `quantity_unit` key). USD row build reused unchanged: `"quantity": equity_usd, "value_usd": equity_usd, "mark_price": 1.0, "entry_price": None, "unrealized_pnl_usd": None, "cost_basis_usd": None`.

---

### Python tests

**New FX-04 arms.** Analog `TestBybitPositionCategories` inverse arms; copy the assertion style (hand-typed, `pytest.approx`, colon-free symbol, refuse-by-name parametrization):
```python
assert pos["symbol"] == "BTCUSD"
assert pos["size_base"] == pytest.approx(0.00166667)  # BTC, the payload's positionValue
assert pos["size_usd"] == pytest.approx(100.0002, rel=1e-9)  # 0.00166667 x 60000
assert pos["unrealized_pnl"] == pytest.approx(4.2, rel=1e-9)  # 0.00007 x 60000
...
assert [r["symbol"] for r in rows] == ["BTCUSD"]
assert ":" not in rows[0]["symbol"]
```
Real-parser helper analog (`real_okx_parse_balance`, no network, instance closed in `finally`):
```python
async def real_okx_parse_balance(payload: dict) -> dict:
    import copy as _copy
    ex = ccxt.okx({})
    try:
        return ex.parse_trading_balance(_copy.deepcopy(payload))
    finally:
        await ex.close()
```
The new helper does the same with `ex.set_markets([ex.parse_market(INST)])` and `ex.parse_position(POS)`, so the P-3 fixture (`markPx` 100000, 2 contracts, `ctVal` 100 USD, expected `size_usd` 200) goes through real ccxt and the real normalizer, never a pre-built row (RESEARCH "Code Examples"; first RED `test_inverse_swap_notional_is_usd_not_coin`). Mock-exchange route analog: `TestFetchPositionsOKX` (`mock_exchange = AsyncMock(); mock_exchange.id = "okx"; mock_exchange.fetch_positions.return_value = ...`).

**`test_allocator_positions_non_ccxt.py`:** split `test_mt5_poll_values_only_usd_so_every_other_code_stays_skipped` (parametrized `["USDT","USDC","EURR","DAI"]`): keep the exact assertion for `["EURR","DAI"]`, add the positive 1:1 arm for USDT/USDC (`quantity == equity`, `value_usd == equity`, `mark_price == 1.0`, `quantity_unit == code`, `warning is None`). Assertion shape to keep:
```python
transport = _RecordingMt5Transport(account=_account(currency=code))
rows, warning = await fetch_allocator_holdings("mt5", _session(transport), API_KEY_ID)
assert rows == []
assert warning == MT5_NON_USD_NOTE.format(ccy=code)
```
Leave `test_mt5_poll_still_values_a_usd_account` (`"quantity_unit" not in rows[0]`) untouched.

**`test_price_rule.py`:** copy `test_price_rule_derivative_keeps_venue_mark` (monkeypatch `ap.fetch_positions`, call `ap._fetch_derivative_rows`, assert `mark_price` and `unrealized_pnl_usd`) for an OKX-inverse arm; update the file's path-census docstring in the same commit and grep the other censuses (a new test file or arm moves several).

PROOF-01 for every gate: byte backup, neuter, RED with the named first arm, `cp` back, `cmp`, GREEN (RESEARCH Validation table, neuter column).

---

### `src/lib/holdings-supersession.ts` (new; utility, transform)

**Analog:** `src/lib/holdings-account-day.ts`: long module docblock stating rule, order and twin, generic row constraint, `accountOf` callback, input order preserved.
```typescript
export function oneKeyPerAccountDay<
  T extends {
    api_key_id: string;
    asof: string;
    updated_at: string;
    holding_type: string;
  },
>(rows: readonly T[], accountOf: (keyId: string) => string): T[] {
```
**Predicate to import, not reimplement** (`src/lib/departed-history.ts`):
```typescript
export function isLiveKey(key: Pick<DepartedHistoryKey, "is_active" | "sync_status" | "disconnected_at">): boolean {
  return (
    (key.is_active ?? true) === true &&
    key.sync_status !== "revoked" &&
    key.disconnected_at == null
  );
}
```
Shape (RESEARCH Pattern 1): `supersede(rows, keys, accountOf) => { counted, departed }`. Partition by `isLiveKey` FIRST, then `oneKeyPerAccountDay(live, accountOf)`. A key ABSENT from `keys` stays in the live set (so `strictAccountOf`'s `HoldingsIdentityError` keeps failing loud, Phase 235 HOLD-01); only a key we can see and judge `!isLiveKey` leaves. Type the key param with the three liveness fields required-nullable, because `isLiveKey` reads an absent field as live and a mistyped select column would silently keep everything live.

**Test analog** (`holdings-account-day.test.ts`): header states "The figures in that file are hand-typed; nothing here derives an expectation from the code under test"; `describe`/`it`, `it.each`. Named arms (RESEARCH): `a departed key that would win the account-day tie does not take the live key's rows`, the liveness matrix (inactive, revoked, disconnected; `sign_in_failed` stays live), absent-key-stays.

---

### `src/lib/queries.ts` `derivePhase07Fields` (service, transform)

**Analog:** itself. Insertion point is between `holdingsFingerprintRows` and the bare `oneKeyPerAccountDay` call:
```typescript
const holdingsFingerprintRows = perKeyRows.map((r) => ({
  symbol: r.symbol,
  venue: r.venue,
  holding_type: r.holding_type,
}));

const dollarRows = oneKeyPerAccountDay(
  perKeyRows,
  strictAccountOf(accountByKey),
);
const holdingsSummary = dollarRows.map((r) => ({
  symbol: r.symbol, quantity: r.quantity, mark_price_usd: r.mark_price,
  value_usd: r.value_usd, venue: r.venue, holding_type: r.holding_type,
  api_key_id: r.api_key_id, side: r.side, entry_price: r.entry_price,
  unrealized_pnl_usd: r.unrealized_pnl_usd,
  quantity_unit: parseReturnsUnit(r.quantity_unit),
  asof: r.asof,
}));
const shownKeyIds = new Set(holdingsSummary.map((h) => h.api_key_id));
```
Replace the `dollarRows` call with `supersede(perKeyRows, apiKeys, strictAccountOf(accountByKey))`; map `counted` and `departed` through ONE shared row mapper (do not duplicate the 12-field literal). `holdingsFingerprintRows` stays built from EVERY key's rows, before the filter (it twins `commit_scenario_batch`'s `contributing` CTE). Correct the false comment above the collapse in the same change: "Departed and superseded keys are already removed by the read, so no cross-key dedup is needed here."

**New parameter.** The read signal needs one more TRAILING DEFAULTED parameter after `accountByKey`, exactly as the two before it were added (`partialReads: ReadonlyArray<...> = []`, `accountByKey: Readonly<Record<string, string>> = {}`): for example `emptyReadKeyIds: ReadonlyArray<string> = []`. Fixtures and callers that predate it compile; `getMyAllocationDashboard` passes the reader's new output.

**Payload fields** follow the optional-field precedent (`partialPositionReads?`, `holdingsFingerprintRows?` on `MyAllocationDashboardPayload`: "Optional so legacy fixtures compile; the dashboard read always sets it"): add `departedHoldings?` and `emptyReadKeyIds?`, extend the `Pick<MyAllocationDashboardPayload, ...>` return type, and add them to BOTH return literals of `getMyAllocationDashboard` (portfolio and `!portfolio` branches spread `phase07`). `apiKeys` is already a parameter with `is_active`, `sync_status`, `disconnected_at`.

**Do not edit** `book-figures.ts` (289 in-flight). Must stay byte-unchanged and green (`git diff --stat origin/main -- <paths>` empty): `fingerprint-unpriced-parity.test.ts`, `fingerprint-venue-server-parity.test.ts`, `fingerprint-sameday-empty-parity.test.ts`, `route.holdings-identity.test.ts`, `route.per-key-aum.test.ts`, `route.test.ts`, `percent-allocated-parity.test.ts`.

### `src/lib/live-holdings-summary.ts` (`allocations/lib/live-holdings-summary.ts`; comment only)

One sentence in the `excludedNotConnected` doc comment becomes false once `holdingsSummary` is live-only: "Its holdings still arrive (`holdingsSummary` is not filtered by key eligibility)". Correct the wording in the same change; no code edit.

### `src/lib/latest-holdings-per-key.ts` (service, request-response; `emptyReadKeyIds`)

**Analog:** itself. The dashboard-only-evidence precedent is `opts.auditEvidence`; the `noAudit` stub makes the evidence reads vanish in scenario mode:
```typescript
const auditEvidence = opts.auditEvidence !== false;
...
const noAudit = Promise.resolve({ data: null, error: null });
const [latestRes, pollRes, newestPollRes, unpricedRes] = await Promise.all([
  supabase.from("allocator_holdings").select("asof")...,
  auditEvidence ? supabase.from("audit_log")...eq("metadata->>final_status", "complete")... : noAudit,
  auditEvidence ? supabase.from("audit_log")... : noAudit,
  supabase.from("allocator_equity_derived")...
]);
```
The "read with zero positions" evidence is `cleanEmptyPollDay` (not `cleanPollDay`), the helper the reader already uses in its two clean-empty branches:
```typescript
if (cleanPollAsof !== null && (latestAsof === null || cleanPollAsof > latestAsof)) { ... hasRows: false }
if (latestAsof !== null &&
    cleanEmptyPollDay(newestPollRes.data?.[0]?.metadata ?? null) === latestAsof) { ... hasRows: false }
```
`hasRows: false` covers three different facts (clean-empty, native-unpriced marker, later clean poll with a non-zero `row_count`), so record WHY per key and keep only the clean-empty case, then only when `reading.day === newestByAccount.get(accountOf(key.id))`. Return it beside `partialReads` / `accountByKey` / `markerReadError`. In scenario mode (`auditEvidence: false`) the list is `[]` by construction; pin with a test. **Do not touch** the account-supersession logic (`newestByAccount` / `toRead`): the departed-sibling case is routed to 295.

**Test analog** (`latest-holdings-per-key.test.ts`): the `fetchLatestHoldingsPerKey: a same-day clean empty newest poll hides the key (D-02)` describe (Cases A-I). Named arm `only a clean poll that read zero rows is an empty read`.

### `src/lib/portfolio-exposure.ts` `fetchHoldings` (service, request-response)

**Analog:** itself:
```typescript
const keysRes = await supabase
  .from("api_keys")
  .select(KEY_IDENTITY_COLUMNS)
  .eq("user_id", userId)
  .limit(HOLDINGS_ROW_CAP);
...
const accountOf = keyAccountOf(keys);
...
const counted: HoldingRow[] = [];
for (const asof of Array.from(byDay.keys()).sort()) {
  counted.push(...oneKeyPerAccountDay(byDay.get(asof)!, accountOf));
}
return counted;
```
Replace the per-day call with `supersede(byDay.get(asof)!, keys, accountOf).counted` (still per day, never over the window, D-03/D-11). Do NOT widen the shared `KEY_IDENTITY_COLUMNS` (the per-key reader shares it and its tests pin it); add a LOCAL `SERIES_KEY_COLUMNS = \`${KEY_IDENTITY_COLUMNS}, is_active, sync_status, disconnected_at\`` (all three are in `API_KEY_USER_COLUMNS_ARR`) and widen `KeyRow` accordingly.

**Pin to re-state, not loosen** (`portfolio-exposure.test.ts`, "the key-identity read (T-170.4-40)"):
```typescript
const identityColumns = (selectArg: string) =>
  new Set(selectArg.split(",").map((c) => c.trim()));
expect(identityColumns(keysResolver.selectArg)).toEqual(
  identityColumns(KEY_IDENTITY_COLUMNS),
);
expect(keysResolver.selectArg).not.toMatch(/secret|passphrase|encrypted|raw_payload/);
```
Re-pin to the exact union with the three liveness columns (still an exact-set assertion plus the secret regex). The existing `keyRow(...)` fixtures lack liveness fields (read as live), so only new arms add them. Per-day arm analog: "the rule runs per asof day, never once over the window". First-RED arm: `a revoked key's old rows are not in the net series`.

---

### `src/app/(dashboard)/allocations/lib/key-exposure.ts` (new; utility, transform)

**Analog:** `lib/exposure-snapshot.ts`: pure builder, TYPE-ONLY imports of the data-contract types, `Pick<PayloadHolding, ...>` input, `null` for an empty book.
```typescript
import { isCashHolding } from "@/lib/closed-sets";
import type { ExposureSlice, ExposureSnapshot } from "@/lib/portfolio-exposure";
import type { MyAllocationDashboardPayload } from "@/lib/queries";

type PayloadHolding = MyAllocationDashboardPayload["holdingsSummary"][number];
export type ExposureHoldingRow = Pick<
  PayloadHolding,
  "api_key_id" | "venue" | "symbol" | "holding_type" | "side" | "value_usd" | "asof"
>;
export function exposureSnapshotFromHoldings(rows: ReadonlyArray<ExposureHoldingRow>): ExposureSnapshot | null {
  if (rows.length === 0) return null;
  ...
    if (isCashHolding(r)) { cashUsd = (cashUsd ?? 0) + r.value_usd; }  // ROUTE-08: cash is not exposure
```
Per key: group `holdings` by `api_key_id`, call `exposureSnapshotFromHoldings(rowsOfKey)`. A null snapshot for a key in `emptyReadKeyIds` prints `$0` for Gross, Net, Long, Short and `—` for Cash (OI-4, C-3, OI-10). Live keys only (`isLiveKey`). Sort by label ascending until the Capital plan (OI-2).

**Key label (ruled: the shipped `apiKeyLabelById` fallback).** The helper, read in full:
```typescript
export function apiKeyLabelById(
  apiKeys: ReadonlyArray<{ id: string; exchange: string; label: string }>,
): Map<string, string> {
  const m = new Map<string, string>();
  for (const k of apiKeys) {
    const { exchange, nickname, maskedTail } = dataSourceLabel(k);
    m.set(k.id, `${exchange} — ${nickname ?? maskedTail}`);
  }
  return m;
}
```
What "fallback" means precisely: a key WITH no nickname gets `{Exchange} — ••••{last4}` (never a raw id). A key ABSENT from `apiKeys` has NO map entry, and the panel's own idiom is `keyLabels.get(h.api_key_id) ?? null`, so its label is `null` (the Holdings and Open Positions rows then show no caption). The per-key table must follow the same rule: a row for a live key absent from `apiKeys` still renders (or the columns stop summing to the card), the Key cell never prints the raw key id, and no new string is invented (OI-4); the cell text for a null label is the one open copy point to put to the coordinator. `HoldingsIdentityError` fail-loud path unchanged.

**Long/Short** are computed INSIDE `ExposureByClass` today; extract to `longShortOf(snapshot)` in `exposure-snapshot.ts` and have BOTH `ExposureByClass` and `key-exposure.ts` call it (the card's rendered output stays byte-identical, `ExposureByClass.test.tsx` unchanged). Current inline code to move:
```typescript
const long = snapshot.slices.reduce((a, s) => (s.signedValueUsd > 0 ? a + s.signedValueUsd : a), 0);
const short = snapshot.slices.reduce((a, s) => (s.signedValueUsd < 0 ? a - s.signedValueUsd : a), 0);
```
**Test analog** (`exposure-snapshot.test.ts`): file-local `row(over)` factory and hand-typed literals ("Every expected total below is a hand-typed literal, never a sum computed by the code under test"). The sum test uses INTEGER-dollar fixtures so equality is exact; never `toBeCloseTo` (Pitfall 7). Cash sum treats `—` (null) as no amount. First-RED arm `each column's sum equals the combined card`. Card-test analog for the cell assertions: `ExposureByClass.test.tsx` (`screen.getByTestId("kpi-gross").textContent` is `"$400,000"`).

---

### `src/app/(dashboard)/allocations/widgets/positions/KeyExposureTable.tsx` (new; component, render)

**Analogs:** `components/OpenPositionsTable.tsx` (data panel, `ResponsiveTable`, `<thead>`, `<tfoot>`, `font-metric tabular-nums`, 44px rows) and `ExposureByClass.tsx` (cells print through `formatUsd`, null prints `—`, no tone on direction).

**Scaffold to copy** (`OpenPositionsTable`):
```tsx
<section className="mt-6 rounded-sm border border-border bg-surface">
  <div className="flex items-center justify-between border-b border-border px-4 py-3">
    <h3 className="text-sm font-semibold uppercase tracking-wider text-text-primary">Open Positions</h3>
  ...
  <ResponsiveTable label="Open positions">
  <table className="w-full text-sm">
    <thead>
      <tr className="border-b border-border text-left text-micro uppercase tracking-wider text-text-muted">
        <th className="px-4 py-2 font-semibold">Venue / Symbol</th>
        <th className="px-4 py-2 text-right font-semibold">Quantity</th>
    ...
    <tfoot>
      <tr className="border-t border-border bg-page/40">
```
Adapt per UI-SPEC: `<h4>` eyebrow `Exposure by key` (micro-eyebrow style); `ResponsiveTable label="Exposure by key"` (OI-3; labels must be unique across the tab, see `ResponsiveTable`'s docblock); `<th scope="col">` headers with `px-4 py-3`, `tracking-[0.14em]`, figure columns right-aligned; Total row in `<tfoot>` with `<th scope="row">Total</th>`; figure cells `font-metric tabular-nums text-text-primary` through `formatUsd`, never toned; rows at least 44px (`OpenPositionsTable` uses `style={{ minHeight: 44 }}`). The Total row prints the card's `totalGrossUsd`, `totalNetUsd`, long, short, `cashUsd`. A `—` cell carries sr-only text from shipped strings only (OI-4). No `Capital` column until the held Capital plan.

### `src/app/(dashboard)/allocations/ExposureSection.tsx` (new; component, render)

**Analog:** the inline section in `HoldingsTabPanel.tsx` it replaces:
```tsx
<section aria-label="Exposure" className="grid grid-cols-1 gap-4">
  <h3 className="text-sm font-semibold uppercase tracking-wider text-text-primary">Exposure</h3>
  <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
    <ExposureByClass snapshot={exposureSnapshot} />
    <NetExposureChart {...props.exposure.netSeries} />
    <div className="lg:col-span-2">
      <AllocationOverTime {...props.exposure.allocationSeries} />
    </div>
  </div>
</section>
```
Keep `aria-label="Exposure"` (the agreement test's `exposureSection()` selects `section[aria-label="Exposure"]`) and `grid grid-cols-1` (Phase 170.2: a bare grid blows `#main-content` sideways). New order in ONE column, `gap-4`, `lg:grid-cols-2` wrapper removed: card, `KeyExposureTable`, `NetExposureChart`, `AllocationOverTime`.

### `src/app/(dashboard)/allocations/HoldingsTabPanel.tsx` (component, render)

**Analog:** itself. Hunks (keep apart from 289's G1/G2/G4/G5; rebase on `origin/main` before each push):
1. one insertion at the top of the root grid, `<div data-tab-panel="holdings" className="grid grid-cols-1 gap-8">`: `<ExposureSection .../>` as first child.
2. delete the top strategy-row `HoldingsTable` + `AllocateDialog` block and re-mount it as the **Recorded allocations** block in the OLD Exposure slot (keeps the hunk off the Positions header span and dust control).
3. toggle state unchanged: `const [showRevoked, setShowRevoked] = useState(true);`.

**Departed rows.** Build them with the SAME mappers as `spotHoldingRows` / `openPositionRows` (both `useMemo`, ids `` `${ref}#${h.api_key_id}` ``) from `departedHoldings`, with `departed: true`; they never enter the dust loop. `bookEquity`, `readDay`, `dustIds`, `exposureSnapshot` keep reading live-only `holdingsSummary` (no edit). **`flagByRowId` must mirror what the tables show**, now for BOTH tables (Open Positions gains the toggle). Current memo:
```typescript
const spotShown = showRevoked
  ? spotHoldingRows
  : spotHoldingRows.filter((r) => !keyNeedsAttention({
      sync_status: r.source_key_sync_status,
      disconnected_at: r.source_key_disconnected_at,
    }));
const renderedIds = [...spotShown, ...openPositionRows]
  .map((r) => r.id)
  .filter((id) => showSmall || !dustIds.has(id));
```
After this phase, `renderedIds` = spot rows shown (live + departed when `showRevoked`, attention rows filtered when off) plus derivative rows shown under the SAME rule (Open Positions hides departed and attention rows when the toggle is off, "as the spot table does"), minus hidden dust. A flag whose rows are all absent comes back in `unmatched`, so a mismatch makes a flag vanish from the row and reappear in the list; test it. Read-day notes take `showRevoked ? departed : []` so every shown row is dated (OI-6).

### `src/app/(dashboard)/allocations/components/HoldingsTable.tsx` (component, render)

**Analog:** itself. Toggle filter and counter, D-16 sites 1-2 (legacy) and 4-5 (`DesignHoldingsTable`, unmounted in production, moved in lockstep through one shared helper such as `rowIsHiddenByToggle`):
```typescript
const visibleHoldings = showRevoked
  ? holdings
  : holdings.filter((h) => !keyNeedsAttention({
      sync_status: h.source_key_sync_status,
      disconnected_at: h.source_key_disconnected_at,
    }));
const hiddenCount = showRevoked
  ? 0
  : holdings.filter((h) => keyNeedsAttention({...})).length;
```
Add `departed?: boolean` to `HoldingRow`; hide a row when `keyNeedsAttention(row) || row.departed === true`, in BOTH filter and counter. **There is no Holdings total row at HEAD** (`grep` for `Total` / `tfoot` in `HoldingsTable.tsx` finds nothing), so "departed rows enter no Holdings total" is satisfied by adding none; the totals that exist are the card, the per-key table and the Open Positions footer (a P&L total).

**Unit hover discriminator** (current helper fires on any parsed unit with a finite mark; after FX-04/FX-05 OKX and USDT rows would falsely read "converted from X at the stored daily X close"):
```typescript
function nativeValueBasis(h: HoldingRow, unit: string | null): string | null {
  if (unit === null) return null;
  const mark = h.mark_price_usd;
  if (mark == null || !Number.isFinite(mark)) return null;
  return `${nativeAmount(h.quantity, unit)} × ${formatUsdPrice(mark)}, converted from ${unit} at the stored daily ${unit} close`;
}
```
Planner names the discriminator (RESEARCH A4: venue is `mt5` and mark is not exactly 1). Pin: the MT5 BTC row keeps its hover text and value; OKX and USDT rows have none. Quantity cell rule reused in both tables:
```typescript
const nativeUnit = parseReturnsUnit(h.quantity_unit);
...
{nativeUnit !== null ? nativeAmount(h.quantity, nativeUnit) : formatQuantity(h.quantity)}
```
**G11 rename:** the strategy-row table's `<h3>` `Strategies` and its `<ResponsiveTable label="Strategies">` become `Recorded allocations` (OI-3). Leave `Go to Strategies →` and `Set the mark from Strategies` (they name the page). First RED: `HoldingsTable.strategy-rows.test.tsx` (`expect(screen.getByText("Strategies"))`), then re-pin (Rule 9).

### `src/app/(dashboard)/allocations/components/OpenPositionsTable.tsx` (component, render)

**Analog:** itself. It has NO toggle at HEAD (props: `rows`, `hiddenRowIds`, `flagged`). Add `departedRows?: OpenPositionRow[]` and `showDeparted?: boolean` (the panel's `showRevoked`). Semantics (CONTEXT "After phase research"): at the default (on) today's display is unchanged plus departed rows with their chip; **off hides departed AND attention rows, as the spot table does**; the footer total never includes departed rows. The footer pass iterates ONLY `rows`:
```typescript
let totalUnrealized = 0; let reported = 0;
const untrusted: LiveHoldingsPart = { amount: 0, count: 0, unavailable: 0 };
for (const r of rows) {            // stays `rows`; departed rows never enter this loop
  const known = holdingEquityIsReported({ holding_type: "derivative", value_usd: r.notional_usd, unrealized_pnl_usd: r.unrealized_pnl_usd });
  if (!known) continue;
  ...
}
const shownRows = hiddenRowIds ? rows.filter((r) => !hiddenRowIds.has(r.id)) : rows;
```
With the toggle off, attention-key rows in `rows` are removed from the BODY only (their P&L stays in the footer, disclosed by the key-trust note, as for the spot table's non-total counters); body renders live then departed when shown; empty state tests `rows.length === 0 && shownDeparted.length === 0`. The chip and strikethrough already come from `keyAttentionChipLabel` and the `isUntrusted` cell classes, so a departed row wears the shipped chip with no new style. `OpenPositionRow` gains `quantity_unit?: string | null`; the Quantity cell prints `nativeAmount(r.quantity, parseReturnsUnit(r.quantity_unit))` else the shipped `formatQuantity`. **Do not add a column**: `OpenPositionsTable.all-columns.test.tsx` pins EXACTLY 7 column headers ("drop-one fails loud"); the unit rides inside the Quantity cell. First-RED arm: `departed rows count in no footer total`.

### `src/app/(dashboard)/allocations/lib/history-gate.ts` (utility, transform)

**Analog:** itself. Today `bookEmpty` reads only `holdingsSummary`:
```typescript
export function historyGate(payload: HistoryGateInput): HistoryGate {
  const bookEmpty = (payload.holdingsSummary ?? []).length === 0;
  const empty = bookEmpty && !(payload.hasSyncing ?? false);
  if (empty && payload.hasConnectedKeys !== true) return "no_eligible_key";
  if (payload.equityHistoryState !== "ready") return "rebuilding";
  return "ready";
}
```
Ruled: the gate stays byte-identical in behaviour. Add `departedHoldings` to `HistoryGateInput`'s `Pick<MyAllocationDashboardPayload, ...>` and count `holdingsSummary` plus `departedHoldings` in `bookEmpty`. Test analog `history-gate.test.ts` (`describe("historyGate", ...)`, conservative-default arms); named arm `an allocator whose only keys are departed keeps its ready history`; neuter: drop `departedHoldings` from `bookEmpty`.

---

## Test re-pins (modify, never loosen)

### `HoldingsTabPanel.exposure-agreement.test.tsx`

The describe "167.1.1 SC-1" (key-b `sync_status: "revoked"`) pins the OPPOSITE of EXPO-04 today (Holdings 65000, Open Positions 150000, marker `total` 65900 / `untrusted` 24700). **The shipped DOM helpers sum RENDERED ROWS**, so the re-pin is not just new numbers:

```typescript
function holdingsTotal(): number {
  return bodyRows(section("Holdings")).reduce(
    (sum, tr) => sum + parseMoney(tr.querySelectorAll("td")[4].textContent ?? ""),
    0,
  );
}
function openPositionsNotional(): number {
  return bodyRows(section("Open Positions")).reduce((sum, tr) => {
    const cell = tr.querySelector('td[title^="Notional exposure"]');
    return sum + parseMoney(cell?.textContent ?? "");
  }, 0);
}
```
`bodyRows` is `tbody > tr`, and `HoldingsTable` has no total row; the Open Positions footer is a P&L total, not notional. With the toggle default ON, departed rows are in the DOM, so these helpers would STILL return 65000 / 150000 and the "departed rows are in no total" claim would pass vacuously or fail for the wrong reason. What the plan must do:

1. Add a DOM marker on departed body rows (for example `data-departed="true"` beside the existing `data-position-row`) in `HoldingsTable` and `OpenPositionsTable`, and make `holdingsTotal`, `openPositionsNotional`, `holdingsTokens` and `openPositionTokens` skip `tr[data-departed]`, so the agreement invariant is restated over LIVE rows: card Gross plus Cash equals live Holdings rows plus live Open Positions notional (CONTEXT). Then the SC-1 figures become Holdings 40000 and Open Positions 100000 (key-a only), with the marker arms recomputed on live-only `byRef`.
2. Add separate departed-row readers: with the toggle on, key-b's rows (spot 25000, swap -300 P&L) ARE rendered with their chip, and they are absent from the card and every total; with the toggle off (checkbox cleared), they are not rendered at all.
3. Neuter first: the new arms must fail on HEAD code (RESEARCH first-RED `the departed key's row leaves the card and both table totals`), then PROOF-01.
4. `renderPanel`'s hand-built `payload` literal lists fields one by one; it must pass `departedHoldings` (from `book.phase07`) and `emptyReadKeyIds`, otherwise the departed arms render nothing. `readBook` must pass the reader's new `emptyReadKeyIds` as the new trailing `derivePhase07Fields` argument.
5. Do NOT add a world that asserts "no rows counted" for a live key superseded by a newer departed sibling (that outcome is the routed-to-295 limit and CONTEXT says no test asserts it as desired). A test that the FINGERPRINT tokens are unchanged by the filter is fine and independent.
6. Keep `the read column string is the dashboard's own` green: `queries.ts` must still contain the exact `DASHBOARD_COLUMNS` string.

Reuse the file's `fakeClient`, `readBook`, `renderPanel`, `key()`, `spot()`, `deriv()`, `poll()` helpers; keep "Every expected figure is a literal the author derived from the fixture".

### Other re-pins

| File | What moves | Rule |
|---|---|---|
| `queries.my-allocation.test.ts` | the arms that feed `result.holdingsSummary` into `liveBaselineMetricsFromPerKeyDailies` / `emptyLiveBaselineMetrics` (and the "custody total" 50_000 and 125_000 arms) lose non-vacuity because `holdingsSummary` equals the live set. Give each a NEW discriminating fixture: assert the live sum AND that `departedHoldings` is non-empty summing to the hand-typed 20_000, so removing the filter turns both RED. Rebuild the "buggy blend that folds in revoked key-B" rivals with explicit hand-typed weights. | numbers alone are not a re-pin |
| `queries.holdings-per-key.test.ts` | add `FIND-06: a revoked key's rows are not in holdingsSummary` (RED on HEAD) and `holdingsFingerprintRows still holds every key` (existing arm "the fingerprint rows keep EVERY contributing key's tokens" is the analog). | |
| `portfolio-exposure.test.ts` | exact-union select pin (above); new arms with liveness-bearing `keyRow`s. | exact set kept |
| `HoldingsTable.strategy-rows.test.tsx` | RED on the rename, then re-pin. | Rule 9 |
| `latest-holdings-per-key.test.ts` | new `emptyReadKeyIds` arms; the scenario mode returns `[]`. | |

## Shared Patterns

### One departed predicate (Rule 7)
**Source:** `isLiveKey` in `src/lib/departed-history.ts` (excerpt above). **Apply to:** `holdings-supersession.ts`, `key-exposure.ts`. `keyNeedsAttention` (`src/lib/closed-sets.ts`) stays the chip and toggle predicate ONLY, flagged as such in the plan (a failing sign-in key is live and counts).

### No USD magnitude, no venue text in a refusal
**Source:** `BybitPositionReadRefused` + static `BYBIT_*_REASON`. **Apply to:** `OkxPositionReadRefused` and any new refusal (T-115-05).

### Hand-typed fixtures; independent oracles
**Source:** headers of `holdings-account-day.test.ts`, `exposure-snapshot.test.ts`, `HoldingsTabPanel.exposure-agreement.test.tsx`. **Apply to:** every new gate. The FX-04 fixture goes through the REAL ccxt parsers and the REAL normalizer.

### Optional payload field, defaulted trailing parameter
**Source:** `partialPositionReads?` / `holdingsFingerprintRows?` (payload type); `partialReads = []` / `accountByKey = {}` (derive params). **Apply to:** `departedHoldings?`, `emptyReadKeyIds?`, the new derive parameter.

### Dashboard-only evidence, scenario mode untouched
**Source:** `fetchLatestHoldingsPerKey` `opts.auditEvidence` / `noAudit`. **Apply to:** `emptyReadKeyIds`.

### Fail loud
**Source:** `strictAccountOf` / `HoldingsIdentityError`; `fetchHoldings` throws on PostgREST error and on the row cap. **Apply to:** all new reads. A read error throws to `allocations/error.tsx`, never an empty card. A key absent from `apiKeys` is NOT departed.

### Number formatting and unit print
**Source:** `formatUsd`, `formatUsdSigned`, `formatUsdPrice` (`@/lib/dollar-validation`); `parseReturnsUnit` / `nativeAmount` (`@/lib/factsheet/returns-unit.ts`; `RETURNS_UNIT_RE = /^[A-Z]{2,10}$/` accepts `USDT`, `USDC`, `BTC`; same pattern as the DB CHECK `allocator_holdings_quantity_unit_code`). `formatUsd(null)` prints `—`.

### No new Next API
AGENTS.md: "This is NOT the Next.js you know". This phase adds no Next API (plain React components, server TS inside the existing `cache()`-wrapped read); each plan notes it. DESIGN.md governs every visual decision (UI-SPEC already carries tokens).

## No Analog Found

| File / Concern | Role | Data Flow | Reason |
|---|---|---|---|
| `<tfoot>` with `<th scope="row">Total</th>` | component detail | render | No shipped table has a row-header Total cell (`OpenPositionsTable`'s footer label is a `<td colSpan>`). Use UI-SPEC text and `TableHeaderCell`'s `scope` prop (`src/components/ui/Table.tsx`). |
| sr-only reason text on a `—` cell (no reading, no cash row) and the Key cell text for a null label | component detail | render | No 288 string (OI-4). Founder or coordinator copy question; never invented. |
| The Capital column | component | render | Reads Phase 289's per-key terminal, not on main and not yet named (`289-RESEARCH` recommends `key_terminals` only as `[ASSUMED]`). Held plan, waits for 289's backend PR. |

## Findings the planner must carry

1. The agreement test's DOM helpers sum rendered rows; departed rows need a DOM marker the helpers skip (above), or the "in no total" gate is vacuous.
2. `ExposureSection` keeps `aria-label="Exposure"`.
3. `OpenPositionsTable` has no toggle at HEAD; with the toggle off, revoked-key derivative rows that show today disappear (intended EXPO-04 reading); the 7-column pin forbids a new column.
4. `quantity_unit` must never reach `position_snapshots`, and a non-conforming code must never fail a key's whole `allocator_holdings` upsert; both have named arms in RESEARCH.
5. A live key with no row whose `apiKeys` entry is absent yields `key_label` null (not a raw id): the per-key table must not print a key id.

## Metadata

**Analog search scope:** `analytics-service/services/`, `analytics-service/tests/`, `src/lib/`, `src/app/(dashboard)/allocations/{,lib,components,widgets/positions}`, `src/components/{ResponsiveTable.tsx,ui/Table.tsx}`.
**Read for excerpts (full or ranged):** `positions.py`, `allocator_positions.py` (spot, derivative, MT5 gate, row build), `holdings-account-day.ts`, `departed-history.ts` (predicate), `latest-holdings-per-key.ts`, `portfolio-exposure.ts`, `queries.ts` (derive, payload type), `exposure-snapshot.ts`, `ExposureByClass.tsx`, `OpenPositionsTable.tsx`, `HoldingsTable.tsx` (toggle sites, unit cell, hover helper), `HoldingsTabPanel.tsx` (state, row mappers, flag memo, JSX), `api-key-label.ts`, `history-gate.ts`, `returns-unit.ts`, the agreement test (helpers and the SC-1 describe), and ranges of `test_positions.py`, `test_allocator_positions.py`, `test_allocator_positions_non_ccxt.py`, `test_price_rule.py`, `portfolio-exposure.test.ts`, `exposure-snapshot.test.ts`, `ExposureByClass.test.tsx`.
**Located by `grep` of describe/it headers only, not read in full** (named for re-pin or extension): `history-gate.test.ts`, `OpenPositionsTable.all-columns.test.tsx`, `queries.my-allocation.test.ts`, `queries.holdings-per-key.test.ts`, `latest-holdings-per-key.test.ts`, `HoldingsTable.strategy-rows.test.tsx`.
**Tracked-source gate (#3645):** every named analog and modified path was checked with `git ls-files` (including `closed-sets.ts`, `dollar-validation.ts`, `utils.ts`, `live-holdings-summary.ts`); all tracked, no `.gsd/capabilities` mirror path is named.
**Pattern extraction date:** 2026-12-20
