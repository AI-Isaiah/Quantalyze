# Phase 261: UNITSWITCHEDGES - Pattern Map

**Mapped:** 2026-12-01
**Files analyzed:** 14 (7 modified source, 2 new test files, 5 modified tests/fixtures)
**Analogs found:** 14 / 14
All analog paths verified git-tracked (`git ls-files`). Paths are relative to `analytics-service/` unless prefixed `src/`.

## File Classification

| New/Modified File | Role | Data Flow | Closest Analog | Match |
|---|---|---|---|---|
| `services/unit_switch_series.py` (regime gate, estimate, early-run flow) | service (pure builder) | transform | itself (`build_switched_series`, lines ~353-403) | exact |
| `services/job_worker.py` `_account_binding` (new), `_read_stored_unit_segments`, `_unit_segments_payload` | service | request-response / CRUD (JSONB record) | `_key_binding` (~6375), `_unit_segments_payload` (~6390-6466), read at ~6933 | exact |
| `services/job_worker.py` `_book_switched_series`, `_switched_key_usd`, `_resolve_unit_switch` | service | transform | themselves (research gives line anchors) | exact |
| `services/nav_twr.py` (`NAV_TWR_GUARD_KEYS`, `NavTWRMeta`) | config | n/a | `tiny_base_guard` entry (lines 281-289, 304-316) | exact |
| `services/analytics_runner.py` (`data_quality_flags` TypedDict) | config/type | n/a | `tiny_base_guard: bool` (line 403) | exact |
| `tests/test_nav_twr.py` (closed-set pin ~1485-1497) | test | n/a | itself | exact |
| `tests/fixtures/okx_unit_switch_derive_harness.py` (`key_id`, `venue_account_id` params) | test fixture | request-response | `_build_ctx` line 206, `run_switched_derive` 334 | exact |
| `tests/test_unit_switch_edges.py` (NEW, builder arms + oracle) | test | transform | `tests/test_unit_switch_series.py` `_r2_*` helpers (584-622) | exact |
| `tests/test_okx_unit_switch_edges.py` (NEW, derive arms) | test | request-response | `tests/test_okx_unit_switch_derive.py` CR-02 class (~340-380) | exact |
| key-mode compose test (inside the new derive test file) | test | request-response | `tests/test_okx_unit_switch_key_mode.py::TestAMissingCloseWithholdsTheDayByName` (355-419) | exact |
| `tests/test_okx_unit_switch_derive.py` lines ~204-241, ~447-471 (flip to estimated) | test | request-response | themselves | exact |
| `src/lib/factsheet/unit-segments.ts` (`estimatedDays`, `unitSwitchEstimatedNote`) | utility | transform | `withheldDays` / `unitSwitchWithheldNote` (R3-06) | exact |
| `src/lib/factsheet/unit-segments.test.ts` | test | transform | R3-06 tests lines 126-138, 230-238 | exact |
| `src/app/factsheet/[id]/v2/FactsheetView.tsx` `UnitSwitchDisclosure` (~1562-1590) + 3 test literals | component | request-response | sibling `<p>` notes in same component | exact |

## Pattern Assignments

### `services/job_worker.py` `_account_binding` (service, keyed digest)

**Analog:** `services/rate_limit.py` lines 374-393 (HMAC precedent) plus `_key_binding` (job_worker.py 6375-6385).

HMAC precedent (rate_limit.py 374, 388-393):
```python
secret = os.getenv("INTERNAL_API_TOKEN")   # read at call time, inside the function
...
expected_mac = hmac.new(
    secret.encode("utf-8"),
    f"{payload}.{exp_raw}".encode("utf-8"),
    hashlib.sha256,
).hexdigest()
if not hmac.compare_digest(provided_mac, expected_mac):
    return None
```
Sibling digest to place `_account_binding` beside (job_worker.py 6375-6385):
```python
def _key_binding(key_id: str, scope: str) -> str:
    """R3-01: ... salted with the record's own scope ..."""
    return hashlib.sha256(f"{scope}:{key_id}".encode("utf-8")).hexdigest()
```
Use the research's `_account_binding(venue_account_id, scope) -> str | None` (message `unit_segments.account_binding.v1:{scope}:{uid}`; None on missing secret or blank uid). Check `hmac`, `os` imports already exist in job_worker.py (`hmac` is imported there for other uses; verify with grep before adding).

**Read-path edit** (job_worker.py ~6919-6937), current shape to extend with OR-match plus a named WARNING (closed token and funding label only, mirror the SF2-01 warning style just above it):
```python
logger.warning(
    "derive_broker_dailies: stored unit_segments is unreadable (label=%s, type=%s, keys=%s)",
    funding_label, type(stored).__name__, sorted(...),
)
return _UNIT_SWITCH_STORED_MALFORMED
if stored.get("key_binding") != _key_binding(
    ctx.key_row["id"], allocator_id if is_key_mode else strategy_id
):
    # R2-05: ... derived from scratch, with no refusal.
    return None
return stored
```
**Write-path:** `_unit_segments_payload(..., *, api_key_id: str, binding_scope: str)` writes `"key_binding": _key_binding(api_key_id, binding_scope)` at ~6466. Add `venue_account_id` and `mixed_from_day` kwargs and present-only `account_binding`, `mixed_from_day`, `estimated_days`. Both call sites (key mode and strategy mode) must pass `ctx.key_row.get("venue_account_id")` (`ctx.key_row` selects `*`).

---

### `services/nav_twr.py` + `services/analytics_runner.py` + `tests/test_nav_twr.py` (adding guard key `mixed_days_unvalued`)

**Analog:** `tiny_base_guard` (188 D-02), the most recent guard added.

`nav_twr.py` 304-316: append `"mixed_days_unvalued",` to the tuple, with a dated comment line like `# 188 D-02: ...`. Also declare it in `NavTWRMeta` (beside `tiny_base_guard: bool`, line 289), because a test pins `set(NAV_TWR_GUARD_KEYS) <= set(NavTWRMeta.__annotations__)` (test_nav_twr.py 558).

`analytics_runner.py` line 403, in the `data_quality_flags` TypedDict (mypy strict refuses undeclared literal key):
```python
    tiny_base_guard: bool
    mixed_days_unvalued: bool   # new, with a comment naming it a NAV_TWR_GUARD_KEYS member
```
`tests/test_nav_twr.py` 1485-1497: add `"mixed_days_unvalued",` to the set literal and change `assert len(NAV_TWR_GUARD_KEYS) == 10` to 11 (update the "ten keys" comment). Grep all censuses (`grep -rn "NAV_TWR_GUARD_KEYS" tests/ services/`) before finishing. Do NOT add to TS `headline-basis.ts` GUARD_FLAGS.

---

### `tests/fixtures/okx_unit_switch_derive_harness.py` (harness params)

**Analog:** itself. Hardcoded key row (line 206) to parametrise:
```python
ctx.key_row = {"id": "key-sw", "exchange": "okx", "user_id": "user-sw"}
```
`_build_ctx(*, key_mode, holdings, capture, stored_analytics_row=None, stored_key_inputs=None, stored_csv_rows=())` and `run_switched_derive(*, key_mode=False, holdings_rows=None, balance_details=None, closes="default", marks=(), bills=None, funding=(), deposits=(), total_eq=..., stored_analytics_row=None, stored_key_inputs=None, stored_csv_rows=(), cal=None, expect_raises=None)` (lines 193-200, 334-349). Add `key_id: str = "key-sw"` and `venue_account_id: str | None = None` to both, threading into `key_row` (add `"venue_account_id"` key only when not None, to keep existing arms byte-identical).

Fixture builders to reuse (lines 86-131): `founder_bills(cal)` (USDT days -18,-16; BTC fee bills days -14 x2, -8), `founder_holdings_rows(cal)` (USDT asof -20..-14, BTC 99700 + USDT 300 asof -13..-1), `founder_balance_details()`, `founder_closes(cal, first_back=40)` (100000 + 500*i), `Calendar.now()` / `cal.day(back)`, `bill(...)`. The founder shape has marks from before the coin, so regime is false: use it for the SC-2 arm. For the round-3 shapes build holdings with `_mixed_holdings_rows(cal)` (defined in test_okx_unit_switch_derive.py) and drop one row for the all-or-nothing fallback arm.

---

### `tests/test_okx_unit_switch_edges.py` (NEW derive arms: R3-02, SC-2, SF3-01, flag, key mode)

**Analog:** `tests/test_okx_unit_switch_derive.py` CR-02 class (lines ~340-380).
```python
cal = Calendar.now()
first = await run_switched_derive(cal=cal)
assert first.result is not None and first.result.outcome == DispatchOutcome.DONE
stored = first.prestamp["unit_segments"]

monkeypatch.setattr(ex, "OKX_BILLS_REACH_DAYS", 5)
run = await run_switched_derive(
    cal=cal, bills=_aged_bills(cal), stored_analytics_row={"unit_segments": stored}
)
assert run.prestamp["data_quality_flags"]["unit_switch"] == {
    "coin": "BTC", "last_usd_day": cal.day(14), "first_coin_return_day": cal.day(13),
}
usd_seg, coin_seg = run.prestamp["unit_segments"]["segments"]
assert usd_seg["returns"] == stored["segments"][0]["returns"]
```
`_aged_bills(cal)` (line 340) = founder bills plus USDT days -3, -2. For R3-02 arms: `monkeypatch.setenv("INTERNAL_API_TOKEN", "test-secret")`, first derive with `venue_account_id="uid-1", key_id="key-old"`, second with `key_id="key-new"` and the stored record (same uid = switch kept; different uid = from scratch; unstamped or no secret = key binding only). conftest does not set the token, so existing tests stay on key binding. Leak arm: `uid not in json.dumps(stored)`; digest length 64; differs per scope and per uid.
`run.prestamp` (harness line 186-190) returns the single strategy_analytics row with `data_quality_flags`; use it for `mixed_days_unvalued` and `unit_segments["estimated_days"]`.

---

### Key-mode compose test (R3-07 fallback pin: benign flag, not blocking)

**Analog:** `tests/test_okx_unit_switch_key_mode.py::TestAMissingCloseWithholdsTheDayByName` (355-419). Pattern:
```python
run = await run_switched_derive(key_mode=True, cal=cal, closes=closes)
payload = _key_payload(run)                       # helper at line 56
native = read_native_key_inputs(payload)
series = pd.Series(_rows(run))                    # helper at line 66
terminal = read_realized_terminal(payload)
composed = compose_allocator_equity(
    {"K": series}, {"K": []}, {"K": payload["anchor_usd"]},
    realized_terminal_by_key={"K": terminal},
    unpriced_days_by_key={"K": native.unpriced_days},
    segment_terminals_by_key={"K": dict(native.segment_terminals)},
)
assert composed["unpriced_native_keys"] == [{"api_key_id": "K", "day": None, "hole_days": [...]}]
```
For the re-ruled fallback (no-estimate, one holdings row dropped, no marks): assert `payload["unpriced_days"] == []` (withheld days NOT added), `"key_inputs_mismatch" not in composed["degrade_reasons"]`, and the benign `missing_return_inside_coverage` flag is present (inspect composed output for the exact flag location). Also an estimated-regime arm asserting `unpriced_days == []` and `day_pnl` excludes `U_d`.

---

### `tests/test_unit_switch_edges.py` (NEW builder arms + independent oracle)

**Analog:** `tests/test_unit_switch_series.py` 584-622 (`_r2_close`, `_r2_closes`, `_r2_true_nav`, `_r2_build`, `_r2_marks`).
```python
def _r2_true_nav(day: int) -> float:
    """TRUE USD NAV ... Written from the scenario, never read back from the builder."""
    if day <= 13:
        return 10000.0 - _R2_STABLE_PNL * (13 - day)
    nav14 = 10000.0 + _R2_STABLE_PNL
    qty = 0.75 * nav14 / _r2_close(14)
    cash = 0.25 * nav14 + _R2_STABLE_PNL * (day - 14)
    return cash + qty * _r2_close(day)
```
`_r2_build(**overrides)` passes `SplitPnl(usd_by_day=..., coin_by_day={})`, `anchor_usd=_r2_true_nav(20)`, `anchor_price=_r2_close(26)`, `closes`. Add the review's variant beside it (stable P&L only 11-06..11-14 and the new regime inputs `coin_value_by_eod`, `flow_instants`, first-mark read time). Oracle assertion per day: `(nav(d)-nav(d-1)-F_d)/nav(d-1)` within 1e-12; never assert the review's literals (research table). Holdings rows in the test are `qty * close`. Existing builder tests (lines 640-668) stay valid because the new inputs default to no estimate.

---

### `src/lib/factsheet/unit-segments.ts` (+ test, + FactsheetView)

**Analog:** the R3-06 `withheldDays` path in the same file.
Interface (lines 51-58): add `estimatedDays: string[]` with a doc comment like the `withheldDays` one.
Parser (lines 137-144):
```ts
const withheldDays = raw.withheld_days === undefined ? [] : parseDayList(raw.withheld_days);
if (withheldDays === null) return null;
return { fromReturns, toReturns, baseDay: to.base_day, unpricedDays, withheldDays };
```
Add the identical two-line read for `raw.estimated_days`.
Composer (lines 195-203), copy the shape:
```ts
export function unitSwitchWithheldNote(sw: UnitSwitchView, days: readonly string[]): string {
  const m = days.length;
  if (m === 0) return "";
  return (
    `No stored ${sw.fromUnit} value for ${m} ${m === 1 ? "day" : "days"} around the move into ${sw.toUnit}: ` +
    `${formatUnpricedDays(days)}. The ${sw.fromUnit} figures leave ${m === 1 ? "that day" : "those days"} out.`
  );
}
```
New `unitSwitchEstimatedNote` returns "" for none, else `USD returns on ${m} ${day|days} of the move into ${sw.toUnit} are estimated from daily holdings: ${formatUnpricedDays(days)}.` using `sw.fromUnit` in place of the literal "USD" (no literal unit).
Tests (`src/lib/factsheet/unit-segments.test.ts`): copy 126-138 (parse reads field, dedupes and sorts, absent reads as none, malformed value reads record as absent via `it.each`) and 230-238 (note wording, singular/plural, empty). Import `unitSwitchEstimatedNote` in the import list at line ~14.
Render: add one `<p>` beside the siblings in `UnitSwitchDisclosure` (FactsheetView.tsx ~1562-1590), same classes, `data-testid="factsheet-unit-switch-estimated-note"`. Add `estimatedDays: []` to the three hand-built `UnitSegmentsView` literals (`TimeSeriesChart.unit-switch.test.tsx:104`, `FactsheetView.unit-switch-leverage.test.tsx:68`, `FactsheetView.unit-switch.test.tsx:72-78`); update the paragraph-count and className pins deliberately. Read DESIGN.md / 256-UI-SPEC before the render edit.

---

## Shared Patterns

### Additive, present-only record fields
**Source:** `_unit_segments_payload` (job_worker.py ~6390-6470), `parseUnitSegments`. New fields (`account_binding`, `mixed_from_day`, `estimated_days`) are omitted when empty; old readers (`_stored_unit_switch`, TS parser) ignore unknown keys. No migration (column CHECK is object-only).

### Gate proof (PROOF-01) and RED-first
Every new test arm must be run RED on the Phase 256 code (or a byte-backed neutered copy), restored with `cp` and `cmp`, then GREEN; record verbatim in the SUMMARY. Pre-existing tests that pin "withheld with no marks" (test_okx_unit_switch_derive.py ~204-241, ~447-471) flip by design; update in the same task, keeping the withheld coverage via a dropped holdings row, and note it in the SUMMARY.

### Test commands
`python3 -m pytest` from `analytics-service/` only. Baselines: `tests/test_unit_switch_series.py` 34 passed; derive/key-mode/readers/fetch suite 178 passed. Run mypy strict on touched services.

## No Analog Found

None. Everything has an in-repo twin; the only new primitive is the estimate loop, whose design is in RESEARCH.md "Code Examples" (prototype matched the oracle), and the R3-05 reuse of `nav_marks_apply.placed_flow_instants` (lines ~292-304).

## Metadata

**Analog search scope:** `analytics-service/services`, `analytics-service/tests`, `tests/fixtures`, `src/lib/factsheet`.
**Files scanned:** ~12 read in part (large files by targeted ranges).
**Pattern extraction date:** 2026-12-01
