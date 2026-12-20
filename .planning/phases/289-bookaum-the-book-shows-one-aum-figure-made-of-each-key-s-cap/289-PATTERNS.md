# Phase 289: BOOKAUM - Pattern Map

**Mapped:** 2026-12-20
**Worktree / HEAD:** `/Users/helios-mammut/claude-projects/quantalyze-289`, `25266f6d1` (branch `phase-289-bookaum`)
**Code and test files analyzed:** 24 = 10 backend (4 source modified, 2 new tests, 4 existing tests edited) + 14 UI source files (12 modified, 2 new components `StrategyBreakdownTable`, `NotInAumList`; `AumRow` is recommended inside `GlancePanel.tsx`). UI test files (about 13 edited, new reader tests, one new census, one e2e spec) are grouped under B.2 "UI tests", not counted. Rule rows (CHANGELOG, VERSION, TODOS, grep sweep) are not files.
**Analogs found:** 24 / 24 files (20 exact, 4 role-match). Two ELEMENTS inside matched files have no direct analog (`<tfoot>` Total row, the venue-by-arm basis table), listed at the end.
**Tracked-source gate (#3645):** every path named as an analog was checked in two `git ls-files --error-unmatch` loops covering all of them (including `HoldingsTable.tsx`, `AllocationsTabs.tsx`, `add-allocation.ts`, `exchange.py`, `nav_marks.py`, `equity_reconstruction.py`, the three census tests, `api-key-label.ts`, `ui/Table.tsx`, `e2e/reflow-sweep-authed.spec.ts`, `departed-history.ts`, `account_unit.py`, `nav_twr.py`, `options-cash-basis-literal-pin.test.ts`); all tracked. No capability mirror path is named.

Line numbers are at `25266f6d1` and drift; the symbol is the durable anchor. Excerpts were read this session. Where a number is carried over from 289-RESEARCH.md and was not re-read, it is marked "(research)".

---

# PART A. BACKEND PR (analytics-service, Python only, moves no displayed figure)

## A.1 File Classification

| New/Modified File | Role | Data Flow | Closest Analog | Match |
|---|---|---|---|---|
| `analytics-service/services/allocator_equity_derive.py` (modify: `AllocatorEquity.last_day_levels`, loop in `allocator_equity_curve`, new `read_anchor_basis` reader) | service (frozen pure core) | transform | itself: `AllocatorEquity` dataclass + `read_realized_terminal` | exact |
| `analytics-service/services/allocator_equity_compose.py` (modify: `key_terminals`, `key_omissions`, sum assertion) | service (pure compose) | transform | itself: `failing_key_exits` / `no_capital_exited_keys` additive lists and the `exclusive_fill` canary raise | exact |
| `analytics-service/services/job_worker.py` (modify: key-mode epilogue `anchor_basis` + `anchor_read_day`, helper `anchor_basis_for`, compose job read of the two fields, `_compose` closure pass-through) | service (job epilogue) | event-driven (job) + CRUD (JSONB upsert) | itself: `_key_inputs_payload` and the 167.1.2.2 D-15 additive-field blocks | exact |
| `analytics-service/services/allocator_positions.py` (modify: `_fetch_mt5_account_rows` `credit`) | service | request-response (MT5 poll) | itself: the `balance` diagnostic extraction in the same function | exact |
| `analytics-service/tests/test_allocator_equity_terminals.py` (new) | test | transform | `tests/test_allocator_equity_failing_key_exit.py` | exact |
| `analytics-service/tests/test_aum_venue_oracles.py` (new) | test | request-response (venue read fixture) -> derive -> compose | `tests/test_nav_marks_compose_roundtrip.py` (`derive_key_ccxt`, `compose_curve`) | role-match (the oracle must NOT patch `fetch_account_equity_and_upnl_usd`; see A.3 note) |
| `analytics-service/tests/test_allocator_equity_writer_basis.py` (modify `_stable` + add byte-equal test) | test | transform | itself, `_stable` at ~1455-1466 and sha test at ~1496 | exact |
| `analytics-service/tests/test_nav_marks_compose_roundtrip.py` (modify exact key sets at ~427 and ~442) | test | transform | itself | exact |
| `analytics-service/tests/test_allocator_equity_dropped_day_pnl.py` (modify exact key set at ~1035, Binance) | test | transform | itself | exact |
| `analytics-service/tests/test_allocator_positions_non_ccxt.py` (modify ~1071, add credit tests) | test | request-response | itself: `test_mt5_missing_balance_never_kills_a_healthy_equity_sync` | exact |
| EXPO-02 static scan (inside `test_allocator_equity_terminals.py`) | test | file-I/O (source scan) | `tests/_scan_helpers.py` (`_count_in_text`, `_py_scan_files`) used by `tests/test_app_factory_parity.py`, `tests/test_benchmark_since_census.py` | role-match |
| `CHANGELOG.md`, `VERSION`, `package.json` | config | n/a | repo rule (CLAUDE.md "CHANGELOG discipline") | rule |
| `TODOS.md` entries closed by the ship | config | n/a | repo rule (CLAUDE.md "TODOS.md holds open work only") | rule |
| Wave 0 `grep -n "== {" tests/*.py` sweep | test | n/a | RESEARCH Sec 6 | rule |

## A.2 Pattern Assignments

### `allocator_equity_derive.py` (service, transform)

**Analog 1 (the dataclass to extend):** `AllocatorEquity`, ~lines 1325-1340. A new last field with a default keeps every positional constructor valid (research: only `tests/test_e2_equity_curve_layer.py:26,134` imports the class).

```python
@dataclass(frozen=True)
class AllocatorEquity:
    equity: pd.Series | None
    flags: dict[str, Any] = field(default_factory=dict)
    degrade_reasons: frozenset[DegradeReason] = field(default_factory=frozenset)

    @property
    def is_trustworthy(self) -> bool:
        return _is_trustworthy(self.degrade_reasons)
```

Add `last_day_levels: dict[str, float] = field(default_factory=dict)` after `degrade_reasons`.

**Analog 2 (the loop the terminals must come from, never a second copy of the rule):** `allocator_equity_curve`, ~2808-2821. The check `key_last[k] >= union_days[-1] or k not in rotated_out` decides whether a unit is a terminal. Record the post-`fillna` value so the field and the sum read the same number.

```python
    key_first: dict[str, str] = {}
    key_last: dict[str, str] = {}
    total = pd.Series(0.0, index=union_days, name="allocator_equity")
    for k, series in anchored.items():
        day_map = {str(d): float(v) for d, v in series.items()}
        days_sorted = sorted(day_map)
        key_first[k] = days_sorted[0]
        key_last[k] = days_sorted[-1]
        contrib = pd.Series(day_map).reindex(union_days).ffill()
        if k in rotated_out:
            contrib = contrib.where(union_index <= key_last[k], 0.0)
        contrib = contrib.where(union_index >= key_first[k], 0.0).fillna(0.0)
        total = total.add(contrib, fill_value=0.0)
```

The return site (~2849-2867) is `return AllocatorEquity(total, {...flags...}, frozenset(reasons))`; pass `last_day_levels=` as a keyword.

**Analog 3 (reader for the two new key_inputs fields, `read_anchor_basis`):** `read_realized_terminal`, ~2005-2022. Copy this shape: `None` for absent, raise `ValueError`/`TypeError` with no stored value in the message for a malformed field. RESEARCH Sec 9 asks that a malformed `anchor_basis` / `anchor_read_day` read as `None` and never raise, so the new reader departs from this analog on the malformed branch only (the closed-token check and `_strict_iso_day` become "return None").

```python
def read_realized_terminal(payload: Mapping[str, Any]) -> tuple[str, float] | None:
    raw_day = payload.get("realized_terminal_day")
    raw_usd = payload.get("realized_terminal_usd")
    if raw_day is None and raw_usd is None:
        return None
    if raw_day is None or raw_usd is None:
        raise ValueError("key_inputs realized terminal: day and amount must come together")
    if isinstance(raw_usd, bool) or not isinstance(raw_usd, (int, float)):
        raise TypeError("key_inputs realized terminal: non-numeric amount")
    amount = float(raw_usd)
    if not math.isfinite(amount):
        raise ValueError("key_inputs realized terminal: non-finite amount")
    return date.fromisoformat(str(raw_day)).isoformat(), amount
```

**Naming collision to flag for the planner:** `key_inputs` already carries a field named `priced_through` for native BTC keys (`read_native_key_inputs`, `allocator_equity_compose.py` ~147-189, `through = payload.get("priced_through")`). The terminal field named `priced_through` lives in the `equity_curve` payload, a different row, so there is no clash on the wire, but a planner who greps `priced_through` will hit both. Name the two in the plan and say they are different things.

### `allocator_equity_compose.py` (service, transform)

**Analog (additive present-only list, key id + closed token + ISO day, no amount):** `failing_key_exits` build and emit, ~606-617 and ~1209-1212.

```python
    failing_key_exits: list[dict[str, Any]] = []
    for fk, (freason, fday) in sorted((failing_key_exit_by_key or {}).items()):
        if freason not in FAILING_KEY_EXIT_REASONS:
            raise ValueError("failing_key_exit_by_key: reason is not a known failing-key reason")
        ...
        failing_key_exits.append({"api_key_id": fk, "reason": freason, "day": fday})
...
    if failing_key_exits:
        # Additive, present only when the job named an exited failing key (an older reader never
        # sees it). Key id, closed reason and ISO day only: no amount, level or venue.
        payload["failing_key_exits"] = failing_key_exits
```

`key_terminals` differs in one deliberate way (RESEARCH Sec 1 item 4): it is ALWAYS present (possibly `[]`) on every payload this compose writes, so "absent" means "row written before 289". `key_omissions` follows the present-only voice above.

**Analog (the raise, counts only, canary voice):** the `exclusive_fill` regression canary, ~983-995. Copy the "counts, no USD" wording and the exception type. Only `NavReconstructionError` reaches `_compose_refused`; any other exception is classified `unknown` and retried while the stale row keeps rendering (RESEARCH Pitfall 1).

```python
        exclusive = int(blend.flags.get("exclusive_fill_days", 0))
        if exclusive:
            raise NavReconstructionError(
                "compose: exclusive_fill within a coverage segment — the segment-wise "
                "blend wiring regressed (carry-in #1/#4 canary): a dense segment must "
                f"contain only concurrent days, but {exclusive} day(s) 0-filled a key"
            )
```

**Insertion points (read this session):**
- After `anchor_asof = days[-1]` (~1062, inside the `else` of `if alloc.equity is None or len(alloc.equity) == 0:` at ~1042): group `alloc.last_day_levels` by `parent.get(u, u)` (`parent` is built at ~825 and pruned at ~897), assert `math.isclose(sum, curve_rows[-1]["equity_usd"], rel_tol=1e-9, abs_tol=1e-6)`, else raise. In the empty-curve branch emit `[]` and skip the assertion.
- `priced_through` per key = the max over the key's units of the last index day of `per_key_equity[u].equity` (before the carry).
- Terminal entry (RESEARCH recommendation, planner names it once): `{"api_key_id", "level_usd", "priced_through", "reading_day", "basis"}`, sorted by `api_key_id`, `basis in {"account_equity","wallet_only",None}`, `reading_day` an ISO day or `None`.
- `key_omissions` (CONTEXT "S3 sources from the same compose run", decided): built from `_null_reasons` (`_null_reasons = null_anchor_reasons or {}`, ~626) for the closed tokens dust, nonpositive, balance_error, nonfinite, flow_drop, native_unit, native_unpriced. Entry `{"api_key_id", "reason"}`, no amount. Note the existing readers of `_null_reasons`: `_NATIVE_UNIT_REASON` at ~647, `_NATIVE_UNPRICED_REASON` at ~659, `"dust"` at ~707. A key already named by `unpriced_native_keys` / `no_capital_exited_keys` must not be double-listed, and a key with a terminal must not be listed (RESEARCH Pitfall 4).
- Payload assembly is the `payload: dict[str, Any] = {...}` block at ~1178; `key_terminals` goes at top level (NOT under `inputs`, because `_PARTLY_EMPTY_INPUT_KEYS` pins the `inputs` key set).

**Strict ISO day for the compose-side read of `anchor_read_day`:** `_strict_iso_day`, ~130-146. Reuse it, do not write a second validator.

### `job_worker.py` key-mode epilogue (service, event-driven)

**Analog (the exact seam, and the additive-field voice):** the anchor ladder and `_key_inputs_payload`, ~13146-13257. The two `_anchor_mark` assignment sites are the arm markers: arm 1 at ~13162 (`_anchor_mark = next((... _m.mark_day == _label_day), None)`), arm 2 at ~13227 (`_anchor_mark = _stale_mark`); everything else is arm 3 (the live read).

```python
        _anchor_usd: float | None = (
            _anchor_basis
            if _anchor_null_reason is None and _anchor_basis is not None
            else None
        )
        _key_inputs_payload = {
            "flows": _flows_payload,
            "anchor_usd": _anchor_usd,
            "anchor_null_reason": _anchor_null_reason,
            "anchor_asof": (
                _anchor_mark.marked_at
                if _anchor_mark is not None
                else datetime.now(timezone.utc).isoformat()
            ),
            "venue": venue,
        }
        # 167.1.2.2 D-15 — ADDITIVE optional fields; a reader that does not know them, and
        # a row written before them, are both fine ... No payload version exists on this row,
        # so none is bumped.
        if _day_pnl_usd is not None:
            ...
            _key_inputs_payload["dropped_day_pnl"] = dropped_day_pnl_payload(returns, _day_pnl_usd)
```

Pattern: write `anchor_basis` and `anchor_read_day` with `_key_inputs_payload["..."] = ...` below the dict literal, present-only for a named venue. Put the venue-by-arm table in one pure module-level helper `anchor_basis_for(venue, arm)` (RESEARCH Sec 3) so Phase 301's later Bybit change is one table row.

**Do NOT set the arm at the assignment sites (verified in the excerpt above).** The arm-1 site is `next((... for _m in _stored_marks if _m.mark_day == _label_day), None)`, which can leave `_anchor_mark` as `None`, and arm 2 only fires when `_anchor_mark is None and _anchor_null_reason is None`. A flag set beside the arm-1 `if` would name a Bybit live read `account_equity`, the exact wrong answer BAUM-05 exists to prevent. Derive the arm ONCE, after the ladder and just before `_key_inputs_payload` is built, from the final `_anchor_mark`: `None` means live (arm 3); otherwise compare `_anchor_mark.mark_day` with the label day (equal means arm 1, older means arm 2). A native-unit or native-unpriced key (`_native_key_usd`) is a fourth case the RESEARCH table does not cover (its live arm is priced through `price_live_balance`); the planner must name it. `_mark_read_at` can be `None` (the arm-1 guard at ~13156 tests `_mark_read_at is not None`), so any `mark_day_for(_mark_read_at)` call needs a `None` path.

**`anchor_read_day` is an open conflict, not a settled convention.** RESEARCH A5 proposes one rule for every arm, `mark_day_for(read instant).isoformat()` (`nav_marks.py:205-213`, UTC date minus one day, tz-aware required). CONTEXT's locked "Two dates per terminal" bullet names THREE cases: the stored mark's day for a mark-based anchor (a carried older mark shows its older day); the derive's read day for a live-read anchor; and the realized terminal day for a native BTC key. The one-rule convention matches the first two and contradicts the third. The planner must rule between them and write the rule once; this map does not choose.

**Analog (compose job reads the new fields):** the per-key loop at ~21340-21371 (`dropped_pnl_by_key[...] = read_dropped_day_pnl(payload)`, `_terminal = read_realized_terminal(payload)`, `null_anchor_reasons[api_key_id] = _reason`). Add two parallel dicts the same way and thread them through `_AllocatorKeyInputs`. It IS a `NamedTuple` (`class _AllocatorKeyInputs(NamedTuple)`, ~20405) with eight fields and NO defaults (`anchors`, `null_reasons`, `flows`, `dropped_pnl`, `realized_terminal`, `writer_basis`, `departed_end`, `no_capital_exit`). There are two positional construction sites, ~21720 (the stored-inputs copy, built with `dict(...)` copies) and ~22298 (the live call), and the no-capital apply loop mutates the per-key maps (`null_anchor_reasons.pop(_k, None)` at ~21805; the `(null_anchor_reasons, no_capital_stored.null_reasons)` pair at ~21840). A new field is appended last; update BOTH construction sites rather than giving it a default that the copy at ~21720 would silently lose. Basis data keyed by key id is read-only context for the compose, so it can ride a plain per-job dict captured by the `_compose` closure instead of `_AllocatorKeyInputs`, which avoids touching the no-capital loop at all (planner's call; say which). The `_compose` closure is at ~22185; its call is `compose_allocator_equity(returns_by_key, inputs.flows, inputs.anchors, inputs.null_reasons, benign_flag_tokens=[...], degrade_reasons=[...], departed_end_by_key=inputs.departed_end or None, failing_key_exit_by_key=..., full_history_keys=..., dropped_day_pnl_by_key=inputs.dropped_pnl, tiny_base_days_by_key=..., realized_terminal_by_key=inputs.realized_terminal, ...)`, so a new per-key map is passed as one more keyword the same way. The compose signature (`allocator_equity_compose.py` ~435-460) is `def compose_allocator_equity(returns_by_key, flows_by_key, anchors_by_key, null_anchor_reasons=None, *, benign_flag_tokens=None, degrade_reasons=None, departed_end_by_key=None, full_history_keys=None, dropped_day_pnl_by_key=None, ...)`; the new keyword-only parameter (for example `terminal_meta_by_key: Mapping[str, tuple[str | None, str | None]] | None = None`) goes in that keyword-only tail, defaulted to `None` so every existing caller and test compiles unchanged.

**Parallel-phase boundary (RESEARCH Sec 8):** Phase 300 edits the import near ~317, a block after `_ccxt_full_history_verdict` (~6805) and `run_derive_broker_dailies_job` hunks at ~12284-12296. Keep 289's hunks inside ~13146-13260, ~21340-21420, ~21700-21845 and ~22185-22215. Phase 301 owns `_read_bybit_uta_mark`, `fetch_bybit_stable_wallet_with_status` and the Bybit live arm `_anchor_basis = float(equity)` (~13171-13175). Do not edit those; re-check against `origin/main` before the push.

### `allocator_positions.py` MT5 credit (service, request-response)

**Analog (copy exactly, same function, one block above the edit):** the `balance` diagnostic extraction, ~1326-1336. The house "not reported" pattern: `None` on absent / non-numeric / non-finite, never `0.0`.

```python
    raw_balance: Any = info.get("balance")
    balance: float | None
    try:
        balance = float(raw_balance)
    except (TypeError, ValueError):
        balance = None
    if balance is not None and not math.isfinite(balance):
        balance = None
```

Then `"raw_payload": _cap_raw_payload({"currency": ccy, "equity": equity, "balance": balance, "credit": credit})` at ~1466-1468. `_cap_raw_payload` (~491-502) caps at `RAW_PAYLOAD_CAP_BYTES`; one float cannot approach it. A row whose `value_usd` / `quantity` change because of credit is a defect: credit feeds no figure.

### `tests/test_allocator_equity_terminals.py` (new; test, transform)

**Analog:** `tests/test_allocator_equity_failing_key_exit.py`. Copy: the module docstring that states hand literals and the oracle invariant, `_series`, a `_compose(...)` wrapper over the real `compose_allocator_equity`, and `_curve(payload)`.

```python
from services.allocator_equity_compose import (
    FAILING_KEY_EXIT_REASONS,
    compose_allocator_equity,
)
from services.external_flows import ExternalFlow

def _compose(*, departed=None, exits=None, extra_returns=None, extra_anchors=None) -> dict[str, Any]:
    returns = {"key-A": _series(A_DAYS, 0.0), "key-B": _series(DAYS, B_R)}
    anchors: dict[str, float | None] = {"key-A": A_LEVEL, "key-B": B_ANCHOR}
    ...
    return compose_allocator_equity(
        returns, {k: [] for k in returns}, anchors, {}, **kwargs
    )
```

Fixture shapes required by RESEARCH Sec 9 (single live, two live, carried key, rotated-out, departed `end == L`, `k#holeN`, native T1 exit, no-capital exit, failing exit). The existing 399-compose probe means every existing fixture must pass the new assertion; a fixture that trips it is a design finding, not a fixture to patch (CONTEXT).

**Static EXPO-02 gate** (`test_compose_path_never_reads_holdings`): analog `_scan_helpers.py` `_count_in_text(text, token, lang="py")` / `_py_scan_files()` (used by `test_app_factory_parity.py`, `test_benchmark_since_census.py`). Count `allocator_holdings`, `value_usd`, `notional`, `holdingEquityContribution` as zero in `allocator_equity_compose.py` and the new `anchor_basis_for` helper's source. Comment-masked counting is what `_count_in_text` already does.

### `tests/test_aum_venue_oracles.py` (new; test, request-response through the real read)

**Analog:** `tests/test_nav_marks_compose_roundtrip.py`, `derive_key_ccxt` (~163-232) and `compose_curve` (~235-284). Reuse `compose_curve`, `levels`, `_key_inputs_payload` (from `test_allocator_equity_dropped_day_pnl.py`). **Do not copy the one patch that makes an oracle circular:**

```python
        patch(
            "services.exchange.fetch_account_equity_and_upnl_usd",
            new=AsyncMock(return_value=(equity, False, upl, upnl_unreadable)),
        ),
```

A sibling helper (name chosen by the planner) leaves `fetch_account_equity_and_upnl_usd` real and fills the fake exchange instead, so a notional in the response can reach the code under test:
- OKX: `ctx.exchange.private_get_account_balance = AsyncMock(return_value={"data": [{"totalEq": ..., "upl": ..., "details": [...]}]})`. The real function awaits exactly that call (`exchange.py` `fetch_okx_total_equity_and_upl_usd`, ~4465-4520):

```python
    raw = await exchange.private_get_account_balance()
    data = (raw or {}).get("data") or []
    row = data[0] if isinstance(data[0], dict) else {}
    upl, upl_unreadable = _okx_upl_or_zero(row.get("upl"))
    raw_eq = row.get("totalEq")
    ...
    return (eq if eq > 0 else None), upl, upl_unreadable
```

  `_build_ctx` (`tests/test_derive_broker_dailies_dualmode.py:73-90`, research) already makes `ctx.exchange = AsyncMock()`.
- Bybit: fixture shapes in `tests/test_nav_marks_bybit_uta.py` (~157, 219, 358, research); the mark reads `totalEquity` and `totalWalletBalance` (`equity_reconstruction.py` ~945-961: `return total_equity, total_equity - total_wallet, total_wallet`).
- MT5: `_RecordingMt5Transport` and `_account(**overrides)` in `tests/test_allocator_positions_non_ccxt.py` (~560-616) for the poll; `test_mt5_usd_key_mode_compose_reproduces_every_mark` (`test_nav_marks_compose_roundtrip.py` ~763, research) for the derive.

`OKX_MARKS`, `OKX_TERMINAL`, `at_0010`, `okx_flows`, `series`, `KeyDb` come from the same module's helpers; import, do not redefine.

**Unverified fixture field (RESEARCH A3 / Pitfall 7):** the OKX account-level notional field name `notionalUsd` is `[ASSUMED]`. Read the real response sample before fixing the fixture key, or oracle A cannot fail under its neuter.

### Edits to existing pinned tests (same commit as the code that breaks them)

| Test | Pin (read this session where quoted) | Edit |
|---|---|---|
| `test_allocator_equity_writer_basis.py` `_stable` (~1455-1466) | drops `inputs` and `flags` from a sha256 body | add `key_terminals` and `key_omissions` to the keys `_stable` drops, add one test proving the rest hashes to the unchanged `_FIELDLESS_STITCHED_SHA256`. Do NOT re-pin the sha. |
| `test_nav_marks_compose_roundtrip.py` (~427, ~442) | `assert set(ki) == {"flows", "anchor_usd", "anchor_null_reason", "anchor_asof", "venue", "nav_mark_refusal"}` and the live set `{... "realized_terminal_usd", "realized_terminal_day", "nav_mark"}` | add `anchor_basis`, `anchor_read_day`; add a pin that they are absent for an unnamed venue |
| `test_allocator_equity_dropped_day_pnl.py` (~1035) | exact key set for a Binance key | add the two fields, or leave Binance unnamed and say which in the test (RESEARCH OQ-5) |
| `test_allocator_positions_non_ccxt.py` (~1071) | `assert row["raw_payload"] == {"currency": "BTC", "equity": 0.4213, "balance": 0.4}` | becomes `{..., "credit": None}`; add credit present / absent / NaN / non-numeric cases mirroring `test_mt5_missing_balance_never_kills_a_healthy_equity_sync` (~872-910) |

`test_mt5_missing_balance_never_kills_a_healthy_equity_sync` is the copy source for the credit tests (parametrized `overrides`, `account.pop("balance")`, `fetch_allocator_holdings("mt5", _session(transport), API_KEY_ID)`, assert `rows[0]["value_usd"] == ACCOUNT_EQUITY` and `rows[0]["raw_payload"]["balance"] is None`).

## A.3 Backend shared patterns

### Counts-only errors and logs (T-115-05)
**Source:** `allocator_equity_compose.py` canary raise (~983-995) and `logger.warning("compose: %d key-day(s) ...", count)` (~1130-1160). **Apply to:** the new terminal-sum raise and every new log line. Never a USD level, key id, day or venue text.

### Additive, present-only payload fields, no version bump
**Source:** `job_worker.py` ~13250-13257 (167.1.2.2 D-15) and the `payload["failing_key_exits"]` block in the compose. **Apply to:** `anchor_basis`, `anchor_read_day`, `key_omissions`. `key_terminals` is the one always-present exception (see above).

### Untrusted worker-written JSONB is read defensively
**Source:** `read_realized_terminal` / `read_native_key_inputs` / `_strict_iso_day`. **Apply to:** the compose-side reader of the two new `key_inputs` fields (a closed `basis` set, strict ISO day, anything else reads as `None`).

### Raise route
`NavReconstructionError` only (from `services.nav_twr`, already imported at `allocator_equity_compose.py:59`).

### Gate proof (PROOF-01)
Byte backup, neuter, RED with the named arm, `cp` back, `cmp`, GREEN, recorded verbatim in the plan SUMMARY. The neuter table is RESEARCH Sec 9; each row names the first-RED test. Never `git checkout`, `restore` or `stash`.

### Type gate
From `analytics-service/`: `mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py`. The new dataclass field, the `anchor_basis_for` return `Literal[...] | None` and the new dict fields on `_AllocatorKeyInputs` all fall under it.

---

# PART B. UI PR (TypeScript readers, built to the approved 288 spec, held under P-12 until 155.2 passes)

`node_modules` is absent in this worktree (RESEARCH): `npm ci` first. AGENTS.md: read `node_modules/next/dist/docs/` before writing UI code.

## B.1 File Classification

| New/Modified File | Role | Data Flow | Closest Analog | Match |
|---|---|---|---|---|
| `src/lib/queries.ts` (modify: `keyTerminals`, `keyOmissions` readers; widen `apiKeys` with `history_inclusion` + `account_currency`; payload type) | service (server read) | request-response (SSR) | `readFailingKeyExits` + `readUnpricedNativeAccounts` in the same file | exact |
| `src/lib/glossary.ts` (modify: `TermContext` gains `"allocation"`, `aum.contexts.allocation`) | config | n/a | the existing `aum` entry and `termDefinition` | exact |
| `src/lib/degrade-warnings.ts` (modify: new `allocation.not-in-aum.*` entries, new action ids `A-RECONNECT-TO-COUNT`, `A-INCLUDE-IF-DIFFERENT`, `A-INCLUDE-HISTORY`) | config (copy registry) | n/a | existing entries `allocation.failing-key-sync-failing`, `allocation.unpriced-whole`, and `ACTION_SENTENCES["A-CHECK-IT"]` | exact |
| `AumRow` (new; or inside `src/app/(dashboard)/allocations/components/GlancePanel.tsx`) | component | request-response (props) | `GlancePanel.tsx` `Cell` / `Group` idiom and header stamp | exact |
| `StrategyBreakdownTable` (new, `src/app/(dashboard)/allocations/components/`) | component | request-response (props) | `components/HoldingsTable.tsx` strategies table inside `ResponsiveTable` | role-match |
| `NotInAumList` (new) | component | request-response (props) | `FailingKeyExitNote` / `UnpricedAccountNote` in `AllocationDashboardV2.tsx` + `DegradeLine` | role-match |
| `src/app/(dashboard)/allocations/AllocationDashboardV2.tsx` (modify: mount S2 below `MissingDataMessage`, S3 below S2, remove the old `UnpricedAccountNote` whole-kind and `FailingKeyExitNote` mounts per G7/OI-2) | component | request-response | itself | exact |
| `src/app/(dashboard)/allocations/components/GlancePanel.tsx` (modify: G1 `Strategies` cell replaces `Allocation equity`) | component | request-response | itself | exact |
| `src/app/(dashboard)/allocations/HoldingsTabPanel.tsx` (modify: G2 header, G4 denominator) | component | request-response | itself | exact |
| `src/app/(dashboard)/allocations/lib/dust.ts` (modify: G4 `DUST_RULE_CAPTION`, denominator doc) | utility | transform | itself | exact |
| `src/app/(dashboard)/allocations/lib/book-figures.ts` (modify: `unreportedDerivativeCaption` loses its subject, OI-1; `bookEquityUsd` stays as exposure helper) | utility | transform | itself | exact |
| `src/app/(dashboard)/allocations/AllocationsTabs.tsx` + `components/AddAllocationFlow.tsx` + `lib/add-allocation.ts` (modify: G5 share line, AUM as the divisor) | component / utility | request-response | itself | exact |
| `src/components/exchanges/AllocatorExchangeManager.tsx` (modify: S9 `balanceSegment()` + basis line; new bounded owner read of `kind='equity_curve'`) | component | request-response (client read) | itself: `balanceSegment` and the `kind in key_inputs:<id>` read | exact |
| Tests: `GlancePanel.test.tsx`, `lib/dust.test.ts`, `AddAllocationFlow.test.tsx`, `HoldingsTabPanel.*.test.tsx`, `lib/add-allocation.test.ts`, `lib/book-figures.test.ts`, `degrade-warnings.test.tsx`, new `queries.*` reader tests | test | n/a | `GlancePanel.test.tsx` (mock layout), `src/lib/queries.test.ts` | role-match |
| New import census (no S1/S2 file imports `bookEquityUsd` / `holdingEquityContribution`) | test | file-I/O (source scan) | `src/__tests__/holdings-history-reader-census.test.ts` (and `cvar-reader-census.test.ts`) | role-match |
| e2e: `e2e/reflow-sweep-authed.spec.ts` (add one-strategy and several-strategy fixtures) | test | n/a | itself | exact |
| `CHANGELOG.md`, `VERSION`, `package.json` | config | n/a | repo rule | rule |

## B.2 Pattern Assignments

### `src/lib/queries.ts` (server read, request-response)

**Analog:** `readFailingKeyExits`, ~4445-4490. Copy this shape for `readKeyTerminals`: untrusted JSONB, owner-held ids only (T-186-18), closed sets and calendar-valid days (T-186-19), counts-only log plus `captureToSentry` (T-186-20), a deterministic sort.

```ts
export function readFailingKeyExits(
  flags: unknown,
  derivedPayload: unknown,
  apiKeys: ReadonlyArray<{ id: string; exchange: string; label?: string | null }>,
): FailingKeyExit[] {
  ...
  const raw =
    derivedPayload !== null && typeof derivedPayload === "object"
      ? (derivedPayload as Record<string, unknown>).failing_key_exits
      : undefined;
  const entries: unknown[] = Array.isArray(raw) ? raw : [];
  const byId = new Map(apiKeys.map((k) => [k.id, k]));
  ...
    if (typeof id !== "string") continue;
    const k = byId.get(id);
    if (k === undefined) continue;
    if (reason !== "sync_failing" && reason !== "read_incomplete") continue;
    if (day !== null && !isCalendarDay(day)) continue;
  ...
  if (!Array.isArray(raw) || out.length < entries.length) {
    // T-186-20: counts only, never a key id, label or day.
    const message = `[queries.readFailingKeyExits] ... received ${entries.length}, kept ${out.length}` + ...;
    console.error(message);
    captureToSentry(new Error(message), { tags: { op: "readFailingKeyExits" }, level: "warning" });
  }
```

Differences for the terminals reader: an absent array means "pre-289 payload" (return a distinct `null`/`undefined`, not `[]`, because S1's "appears after the next daily recompute" state keys on it); `level_usd` must be finite; `basis` in the closed set or `null`; the reading day and priced-through are calendar-valid or `null`. The `key_omissions` reader follows the same shape, and `no_capital_exited_keys` has no TS reader yet (RESEARCH Sec 7), so it gets one here by the same pattern.

**Analog for the S1 figure and stamp (read, never re-derive):** `extractTrustworthyDerivedSeries` (~4533-4560) accepts only `version === 2` and a trustworthy curve; `derivedCurveComputedAt` is set at ~5229-5230 and is non-null only when the curve is accepted:

```ts
  const derivedCurveComputedAt =
    curveForSource !== null ? (derivedRow?.computed_at ?? null) : null;
```

S1 reads `equityDailyPoints.at(-1).value` plus that stamp. It never reads `bookEquityUsd`.

**Analog for the payload widening (R6):** the `apiKeys` element type at ~3086-3101 (`id`, `exchange`, `label`, `is_active`, `sync_status`, `last_sync_at`, `account_balance_usdt`, `created_at`, `sync_error`, `last_429_at`, `disconnected_at`). Add `history_inclusion` and `account_currency` in this same type and the select that feeds it. The owner-RLS read of `kind = 'equity_curve'` is at ~5577-5582 (research).

### `src/lib/glossary.ts`

**Analog:** the `aum` entry (~302-306) and `termDefinition` (~322). Extend the union and the entry; the definition text is quoted verbatim in 289-UI-SPEC § Words and number formats.

```ts
export type TermContext = "discovery" | "last12m";   // -> add | "allocation"
  aum: {
    label: "AUM",
    definition: AUM,
    contexts: { discovery: AUM },                     // -> add allocation: AUM_ALLOCATION
  },
export function termDefinition(key: TermKey, context?: TermContext): string {
  const entry: GlossaryEntry = GLOSSARY[key];
  return (context && entry.contexts?.[context]) || entry.definition;
}
```

The `Cell` component (GlancePanel.tsx ~60-90) takes `term?: TermKey` and `termContext?: TermContext` and itself renders `<Term k={term} context={termContext}>{label}</Term>`; the Max DD cell already passes `termContext="last12m"`. So `AumRow`, if built on `Cell`, passes `term="aum" termContext="allocation"`; if it renders `Term` directly (the 24px figure is not a `Cell` value, `VALUE` is the 18px class), it writes `<Term k="aum" context="allocation">AUM</Term>`, matching 289-UI-SPEC's `Term k="aum" context="allocation"`. `Group` is `title` + `children` in a `grid grid-cols-2`. Check the glossary's own constraints (definition at most 200 characters per `GlossaryEntry`'s doc; the spec text is longer: confirm the limit applies to `contexts` too before writing it, otherwise the glossary test goes red).

### `src/lib/degrade-warnings.ts` (copy registry)

**Analog:** the entries around ~470-500 and `allocation.unpriced-whole` at ~543. Each entry is `{ id, surface: "my-allocation", class: "degrade", scope, action, text: (args) => DegradeSegment[] }`, built with `labelSegments(...)`, ending with `{ action: "A-..." }`.

```ts
  {
    id: "allocation.unpriced-whole",
    surface: "my-allocation",
    class: "degrade",
    scope: "key",
    action: "A-CONTACT-CHECK",
    text: (a: { labels: readonly string[]; also: boolean }): DegradeSegment[] => [
      `The total ${a.also ? "also leaves" : "leaves"} out `,
      ...labelSegments(a.labels),
      ` entirely: ${a.labels.length > 1 ? "they" : "it"} cannot be priced in USD right now. `,
      { action: "A-CONTACT-CHECK" },
    ],
  },
```

New action ids copy `ACTION_SENTENCES["A-CHECK-IT"]` (~170): `{ sentence, link: "exchanges", phrase: "Exchanges page" }`. Sentences are quoted verbatim in 289-UI-SPEC § S3. The S3 per-key lines take ONE label (`{label}: ...`), unlike the existing `labels: readonly string[]` entries; keep `labelSegments([label])` so the label renders semibold through `DegradeLine`.

### `AumRow` / S1 and the G1 cell (component)

**Analog:** `GlancePanel.tsx`. Imports, `Cell`, `Group`, the header stamp row, and the `@container` grid. The panel is a `"use client"` component taking `liveBaselineMetrics`, `holdingsSummary`, `allKeysStale`, `noteBelow`; AUM inputs are new props.

```tsx
const CELL = "px-4 py-3 min-w-0";
const LABEL = "text-micro font-semibold uppercase tracking-wider text-text-muted";
const VALUE = "mt-1 font-mono text-lg font-medium tabular-nums whitespace-nowrap";
...
    <section aria-labelledby={titleId} className="mb-3 border border-border bg-surface">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-4 pt-3">
        <h2 id={titleId} className="text-micro font-mono uppercase tracking-[0.18em] text-text-muted">
          Allocation at a glance
        </h2>
        {stamp !== "" && (<p className="text-micro font-mono text-text-muted">{stamp}</p>)}
      </div>
      <div className="@container">
        <div className="grid grid-cols-1 @lg:grid-cols-3">
```

`AumRow` goes first inside the section, above the three `Group`s, separated by an interior hairline. The AUM figure is the 24px headline (`text-h2` + `.font-metric`, spec Typography), not the `VALUE` 18px class; the stamp wraps under the figure below `@lg` of the panel's own container (container query already present). The existing glance stamp (`Figures through ... · holdings read ...`) stays for the return/risk cells.

**G1 (the cell to replace):** the Holdings group's `Allocation equity` cell, which also owns the `unreportedDerivativeCaption` child:

```tsx
            <Cell
              label="Allocation equity"
              testId="glance-book-equity"
              value={formatUsd(equity)}
            >
              {unreportedCaption !== null && (
                <div className="mt-1 text-xs text-text-secondary whitespace-normal">{unreportedCaption}</div>
              )}
            </Cell>
```

Becomes a `Strategies` count cell keeping the `Cell` style; `equity`, `unreportedCaption` and the `bookEquityUsd` / `unreportedDerivative*` imports leave the file. Two open items belong to the planner, not this map: OI-1 (the caption has no subject) and OI-8 (the cell's value when S2 is not rendered).

### `StrategyBreakdownTable` / S2 (component)

**Analog:** the strategies table in `components/HoldingsTable.tsx` (~565-600): `ResponsiveTable` with a distinct `label` (axe `landmark-unique`), `<th scope="col">` headers, `border-b border-border` rows, and the dense-header class set.

```tsx
        <ResponsiveTable label="Strategies">
        <table className="w-full text-sm" data-table="strategies">
          <thead>
            <tr className="border-b border-border text-left text-micro uppercase tracking-wider text-text-muted">
              ...
              <th scope="col" className="px-4 py-2 text-right font-semibold">Actions</th>
```

Give S2's `ResponsiveTable` its own label (for example `AUM by strategy`) so it does not collide with `Strategies`, which co-renders on the holdings tab. The Total row is `<tfoot>` with `<th scope="row">Total</th>`; no existing component uses `<tfoot>` in this table analog, so that markup is new (see No Analog). Sort by capital descending, rows without capital last by name (spec). Capital for the Total row is the S1 figure itself, never a sum of the printed rows. Share and the rounding caption are computed in the UI from the two stored figures through the existing formatters (`formatUsd` from `@/lib/dollar-validation`, `formatPercent` from `@/lib/utils`, `formatDay` / `formatCloseDay`); no new formatter.

The per-key label rule is `apiKeyLabelById` in `src/lib/api-key-label.ts` (spec). Key labels, not ids, reach the UI.

### `NotInAumList` / S3 and the G7 move (component)

**Analog:** `FailingKeyExitNote` and `UnpricedAccountNote` in `AllocationDashboardV2.tsx` (~582-720): sort by label then id, build one `<DegradeLine id=... segments={degradeSegments(id, args)} />` per line, wrapped in a muted paragraph.

```tsx
  const sorted = [...exits].sort(
    (a, b) => a.label.localeCompare(b.label) || a.apiKeyId.localeCompare(b.apiKeyId),
  );
  ...
      <DegradeLine
        key={`${g.reason}|${g.day}`}
        id="allocation.failing-key-sync-failing"
        segments={degradeSegments("allocation.failing-key-sync-failing", args)}
      />
```

S3 differs: one `<p>` per key (`DegradeLine element="p"`), eyebrow `NOT IN AUM` in micro mono, not `role="status"` (the shipped notes are `role="status"`; S3 is static), `max-w-prose`, renders nothing when empty. The shipped three failing-key entries and `allocation.unpriced-whole` MOVE here; their existing mounts at `AllocationDashboardV2.tsx` ~341-349 (`UnpricedAccountNote`, `FailingKeyExitNote`) are removed in the same change so one fact is not printed twice (G7, OI-2: confirm 289 owns G7). The `dated` and `history` kinds of `UnpricedAccountNote` stay (the amber incomplete line is 291's).

### `AllocationDashboardV2.tsx` mounting order

Current order (~285-350): `GlancePanel` then `MissingDataMessage` then the holdings-unpriced-check note, `DepartedHistoryNote`, `UnpricedAccountNote`, `FailingKeyExitNote`, `InsightStrip`. S2 mounts directly below `MissingDataMessage`; S3 directly under S2 (24px gap); the sentence "the glance's 'See the note below' pointer names that message" is a binding comment in the file, so S2/S3 must not be inserted between the glance and `MissingDataMessage`.

### G2 and G4: `HoldingsTabPanel.tsx`, `dust.ts`

**G2 (read this session):** `HoldingsTabPanel.tsx` ~736-741 prints `Allocation equity {formatUsd(bookEquity)}` then `{readDay !== null ? \` · read ${formatCloseDay(readDay)}\` : ""}` and a sentence containing `(and the Allocation equity header above)`. `bookEquity` is `useMemo(() => bookEquityUsd(holdingsSummary), ...)` at ~552 and is passed to the dust partition at ~585 and ~600. Target text `Positions · read {day}` (spec G2); the planner confirms `formatCloseDay` prints the same string as 288's `formatDay`, or follows 288.

**G4:** `dust.ts`:

```ts
export function isDust(row: DustRow, bookEquityUsd: number | null): boolean { ... magnitude < DUST_BOOK_SHARE * bookEquityUsd ... }
export const DUST_RULE_CAPTION =
  "Small positions are under $50 or under 0.1% of allocation equity.";
```

New caption `Small positions are under $50 or under 0.1% of AUM.`. AUM reaches the panel as a prop handed down from `AllocationsTabs.tsx`, NOT from `bookEquityUsd`. When AUM is `—` only the $50 test applies (the existing `bookEquityUsd` null path already degrades that way). `lib/dust.test.ts` (~118) pins the caption verbatim and must go RED before the string changes.

### G5: `AddAllocationFlow.tsx`, `AllocationsTabs.tsx`, `add-allocation.ts`

Share line (`AddAllocationFlow.tsx` ~500-508):

```tsx
  const shareLine =
    !allKeysStale && bookEquityUsd !== null && Number.isFinite(bookEquityUsd) && bookEquityUsd > 0 && parsedAmount.ok
      ? `≈ ${formatPercent(parsedAmount.value / bookEquityUsd, 1, { signed: false })} of your allocation equity (${formatUsd(bookEquityUsd)}).`
      : null;
```

Target: `≈ {p}% of your AUM ({AUM in USD}).`, not rendered when AUM is `—`. The prop is named `bookEquityUsd` (`AddAllocationFlow.tsx:78`, `:174`, passed at `AllocationsTabs.tsx:1051` from the `bookEquity` memo at `:658`). `lib/add-allocation.ts` uses the same divisor in three places the UI-SPEC does not list: `BOOK_EQUITY_UNAVAILABLE_MESSAGE` (`"We cannot size this allocation until your allocation equity is available."`, ~32-34), `aboveBookEquityMessage` (~39-40) and `percent_allocated: (parsed.value / bookEquityUsd) * 100` (~137). RESEARCH OQ-3 recommends they follow G5 (same denominator); that is a planner ruling, listed here so it is not missed. Whether renaming the prop is worth the churn is also the planner's call; the census test cares about the value, not the prop name.

### S9: `AllocatorExchangeManager.tsx` (client component)

**Analog (balanceSegment, ~343-374):** reads `api_keys.account_balance_usdt`, `account_balance_native`, `account_balance_usdt_close_date`, `account_currency`:

```tsx
function balanceSegment(key: ExchangeConnection): ReactNode {
  const unit = parseReturnsUnit(key.account_currency);
  if (unit === null || key.account_balance_native === null) {
    return ` · Balance ${formatUsd(key.account_balance_usdt)}`;
  }
  ...
```

**Analog (owner-RLS browser read of `allocator_equity_derived`, ~860-880):**

```tsx
          const { data, error } = await client
            .from("allocator_equity_derived")
            .select("kind,payload")
            .in("kind", anchorIds.map((id) => `key_inputs:${id}`));
          if (error) throw error;
          const rowById = new Map((data ?? []).map((row) => [row.kind.replace(/^key_inputs:/, ""), row]));
```

S9 needs the same read for `kind = 'equity_curve'` (one row). Keep it bounded: `src/__tests__/unbounded-select-census.test.ts` is on the census list (RESEARCH Sec 7). A key with no terminal (OI-7) keeps the shipped `api_keys` read. The basis line is 12px muted, or amber for wallet-only; `as of {day}` reads the terminal's `reading_day`, and null reads as "not recorded", never as account equity. The key row's button label (`Disconnect`) is NOT renamed here (FQ-15 is 294's).

### UI tests

**Analog for component tests:** `GlancePanel.test.tsx`: `vi.mock("server-only", () => ({}))` first, then mocks for `InsightStrip`, `AlertBanner`, `EquityChart`, `FactsheetProvider`, `FactsheetBody`, `buildAllocatorPortfolioFactsheetPayload`; typed fixture helpers `spot(value, over)` and `deriv(pnl, over)` built with `as Holding`; render `AllocationDashboardV2`. Rule 9: each of the four leaving strings (`Allocation equity`, `of your allocation equity`, `under 0.1% of allocation equity`) gets an absence assertion that goes RED before the string is removed.

**Analog for the import census:** `src/__tests__/holdings-history-reader-census.test.ts` (typed class set, exact counts, comment-stripped corpus via `stripCommentsPreserveLines`, `// @vitest-environment node`). For 289 the property is narrower: no S1/S2 source file imports `bookEquityUsd` or `holdingEquityContribution`. Tests that pin changing strings (RESEARCH Sec 7): `AllocationsTabs.addalloc.test.tsx`, `AddAllocationFlow.test.tsx`, `AllocateDialog.test.tsx`, `GlancePanel.scenario-parity.test.tsx`, `GlancePanel.test.tsx`, `ScenarioComposer.test.tsx`, `HoldingsTabPanel.dust.test.tsx`, `HoldingsTabPanel.positions-header.test.tsx`, `HoldingsTabPanel.unpriced-check.test.tsx`, `lib/add-allocation.test.ts`, `lib/book-figures.test.ts`, `lib/dust.test.ts`, `PortfolioImpactPanel.test.tsx`. Run `copy-census.test.ts`, `degrade-warning-scan.test.ts`, `holdings-history-reader-census.test.ts`, `unbounded-select-census.test.ts`, `public-truth-census.test.tsx`.

## B.3 UI shared patterns

### Copy goes through the registry
**Source:** `src/lib/degrade-warnings.ts` + `src/components/degrade/DegradeLine.tsx` (`<Tag data-degrade-id={id}>` plus `Segment`s, no copy composed in the component). **Apply to:** every S3 line and the S2 incomplete and wallet-only captions.

### Untrusted payload read, owner-held ids only, counts-only log
**Source:** `readFailingKeyExits` (excerpt above). **Apply to:** `readKeyTerminals`, `readKeyOmissions`, `readNoCapitalExitedKeys`.

### No UI sums `key_inputs` rows (288 R1)
The compose asserts the sum; the UI reads `key_terminals`. A read of `anchor_null_reason` for S3 is a read, not a sum, and 289 routes it through `key_omissions` instead.

### Formatters
`formatUsd` (`src/lib/dollar-validation.ts`), `formatPercent` / `formatNumber` (`src/lib/utils.ts`), `formatCloseDay` (`src/lib/factsheet/returns-unit.ts`). No new formatter.

### Colour gates
Amber (`text-warning`) only for `not priced for {day}` and the wallet-only caption; muted for the rest; never red for absence (289-UI-SPEC Color).

---

# No Analog Found

| File / element | Role | Data Flow | Reason |
|---|---|---|---|
| `<tfoot>` Total row with `<th scope="row">Total</th>` in `StrategyBreakdownTable` | component | n/a | The strategies table analog has no `<tfoot>`. Use the 288 spec's text and DESIGN.md table rules; check `src/components/ui/Table.tsx` (in the spec's 25-component inventory) for a shipped tfoot-capable primitive before hand-rolling. |
| Mapping a venue read -> a basis token per arm (`anchor_basis_for`) | utility | transform | No existing venue-by-arm closed-token table in `job_worker.py`; model the closed-set shape on `MARK_REFUSAL_TOKENS` (`nav_marks.py:102-126`) and test it as a table (RESEARCH Sec 9 "basis table"). |

# Metadata

**Analog search scope:** `analytics-service/services/`, `analytics-service/tests/`, `src/lib/`, `src/components/`, `src/app/(dashboard)/allocations/`, `src/__tests__/`.
**Files read in full or by targeted range:** allocator_equity_compose.py (600-640, 975-1000, 1030-1213, 130-189), allocator_equity_derive.py (1320-1345, 2005-2022, 2795-2870), job_worker.py (13145-13330, 21340-21380, 21700-21745, 22160-22215), allocator_positions.py (488-503, 1318-1340, 1420-1470), exchange.py (4465-4525), nav_marks.py (205-213, 345-358), equity_reconstruction.py (945-965), tests (failing_key_exit 1-80, writer_basis 1450-1500, nav_marks_compose_roundtrip 150-290 and 415-450, positions_non_ccxt 586-616 and 868-912 and 1060-1075), queries.ts (3084-3102, 4425-4600, 5225-5240), GlancePanel.tsx, book-figures.ts (95-145), dust.ts, glossary.ts, degrade-warnings.ts (455-575), AllocationDashboardV2.tsx (285-360, 575-720), AllocatorExchangeManager.tsx (335-380, 855-885), AddAllocationFlow.tsx (495-512), HoldingsTabPanel.tsx (grep), add-allocation.ts, ResponsiveTable.tsx, HoldingsTable.tsx (565-600), DegradeLine.tsx.
**Not re-read (carried from RESEARCH, marked "research"):** `test_derive_broker_dailies_dualmode.py` `_build_ctx`, `test_nav_marks_bybit_uta.py` fixtures, `test_nav_marks_compose_roundtrip.py` ~763, `queries.ts` ~5577.
**Pattern extraction date:** 2026-12-20


---

# PART C. SUPPLEMENT (gaps closed after review)

## C.1 Cross-language field-name pin (new test, analog found)

**Analog:** `src/__tests__/options-cash-basis-literal-pin.test.ts` (tracked). It reads `analytics-service/services/job_worker.py`, `src/lib/queries.ts` and the TS reader file RAW from disk with `readFileSync(join(process.cwd(), ...))`, asserts each read is non-empty AND carries its own anchor, and writes the expected key once as an independent literal (`const PINNED_KEY = "options_cash_basis";`) so neither side can drift with the other. Copy this for `key_terminals`, `key_omissions`, `anchor_basis`, `anchor_read_day` and the closed `basis` tokens (`account_equity`, `wallet_only`). CONTEXT's "persisted JSONB contract" Reversibility notes make this the cheapest guard on the rename risk. The reader constant lives in a small `src/lib/<name>.ts` file the way `OPTIONS_CASH_BASIS_FLAG` lives in `src/lib/options-cash-basis-flag.ts`.

## C.2 R10: the dust threshold pinned to the Python constant (analog found)

The value is `USD_FLOORS.dust_nav = 100.0` (`analytics-service/services/account_unit.py:47`, `USD_FLOORS = UnitFloors(dust_nav=100.0, material_equity=100.0, residual_abs_tol=1.00)`). The compose-side name is `DUST_NAV_FLOOR = USD_FLOORS.dust_nav` (`analytics-service/services/nav_twr.py:70`), the one the epilogue judges `abs(_anchor_basis) <= DUST_NAV_FLOOR` with (job_worker ~13198). No TS constant for it exists today (grep of `src/` finds only `dust_nav_guard` payload field names under `src/lib/factsheet/`, which are unrelated). The S3 `.dust` line must print `formatUsd(<that value>)`. Pin it with the C.1 pattern: a TS constant plus a test that reads `account_unit.py` raw, extracts `dust_nav=` from the `USD_FLOORS = UnitFloors(...)` line, and asserts equality with the TS constant, with a literal `100` written once in the test as the independent oracle. Also note the TS `DUST_ABS_USD` / `DUST_BOOK_SHARE` in `lib/dust.ts` are the HOLDINGS dust rule ($50, 0.1%), a different rule; do not reuse them for S3.

## C.3 S2 Return YTD and `feeds {strategy name}` sources

- `perKeyReturnsByApiKeyId: Record<string, DailyPoint[]>` is already on `MyAllocationDashboardPayload` (`queries.ts` ~3524) and is produced by the helpers at ~3852, ~3894 (`for (const [apiKeyId, returns] of Object.entries(perKeyReturnsByApiKeyId))`) and ~3993. It reaches the Overview tree through `AllocationsTabs.tsx` ~1165 (`perKeyReturnsByApiKeyId: props.perKeyReturnsByApiKeyId`) and is consumed today by `ScenarioComposer.tsx` ~3156 and `ScenarioComparePanel.tsx` ~77/243. Return YTD per key is computed from it in the UI (time-weighted from Jan 1 UTC or the first day); there is no existing "YTD from a DailyPoint[]" helper confirmed in this pass, so the planner greps `liveBaselineMetrics` / `ytdTwr` in `book-figures.ts` before writing one. This is a read to verify, not a pattern to copy.
- The key-to-strategy link for `feeds {strategy name}` / `feeds a composite strategy`: the Profile and holdings surfaces already phrase it ("key lists the strategies it feeds under your exchanges", `HoldingsTable.tsx` ~539), but no analog was read that produces the strategy NAME per key for the Overview payload. Unverified; the planner traces it from `apiKeys` / `ownCapitalStrategies` (`queries.ts`) in Wave 0. Listed as an open item below.

## C.4 S3 history reasons: `departedHistoryInclusion`

`src/lib/departed-history.ts` (tracked): `export function departedHistoryInclusion(key: DepartedHistoryKey, keys: readonly DepartedHistoryKey[]): DepartedHistoryDecision` (~272) returns `{ included, until, reason }`. Read this session: `owner_excluded` (history_inclusion `"exclude"`), `no_returns` (no own window), `owner_included` and `account_unknown` (identity token null). Other reasons the spec maps (`same_account_as_connected_key`, `..._later_key`, `..._earlier_key`, `..._pending`) sit lower in the function (not read). `isLiveKey` (~93), `isDepartedKey` (~101) and `departedAnchorOf(row)` (~432) are the neighbouring exports, and `departedHistoryCard`/`departedHistorySentence` (~500, ~523) already turn a decision into a sentence, which S3's registry entries must not duplicate (one fact, one sentence; OI-10 lists `no_returns` and `..._pending` as reachable reasons with no S3 entry). The S3 reader takes `api_keys` rows (needs the widened `history_inclusion`, R6), calls `departedHistoryInclusion` per departed key, and maps `reason` to a registry id.

## C.5 Payload threading: where `failingKeyExits` is copied, so `keyTerminals` / `keyOmissions` must be copied at the same sites

From the grep of `src/lib/queries.ts` (line numbers at this HEAD): the type field `failingKeyExits?: FailingKeyExit[]` at ~3331; the `Pick<...>` unions that name the field at ~4894, ~4966, ~4989 and ~5128; the assembly `failingKeyExits: phase07.failingKeyExits ?? []` at ~4934; the producer `const failingKeyExits = readFailingKeyExits(...)` at ~5202 (beside `readUnpricedNativeAccounts` at ~5195); and the return object at ~5336. A new field that skips one of these is silently dropped between the reader and the component. The comment at ~4955 notes that while history rebuilds `failingKeyExits` is empty by construction; decide the same for `keyTerminals` (S1's "—" state must not read a stale terminal list).

## C.6 Formatter and label helpers (existence confirmed)

`formatDay` (`src/lib/utils.ts:158`), `formatDayTime` (`src/lib/utils.ts:180`), `apiKeyLabelById` (`src/lib/api-key-label.ts:64`), `formatUsd` (`src/lib/dollar-validation.ts`), `formatPercent` / `formatNumber` (`src/lib/utils.ts`), `formatCloseDay` (`src/lib/factsheet/returns-unit.ts`), `Term` (`src/components/ui/Term.tsx`, props `k`, `context`), `Table` primitive (`src/components/ui/Table.tsx`, exists; its tfoot support was not read).

## C.7 Full census list (the earlier `ls` was truncated)

`src/__tests__/` census files at this HEAD: `accounttruth-census`, `annualization-census`, `computed-at-reader-census`, `copy-census`, `cvar-reader-census`, `display-sign-census-misses` (tsx), `figure-gate-census`, `holding-scope-key-census`, `holdings-history-reader-census`, `key-storage-census`, `marksource-okx-census-sql`, `options-cash-wallet-withhold.census`, `public-truth-census` (tsx), `recompute-verdict-census`, `unbounded-select-census`. For the UI PR's tokens the ones that bind are: `computed-at-reader-census.test.ts` (S1 adds a `computed_at` reader through `derivedCurveComputedAt`; the planner reads its class list and registers the new reader the way it expects), `copy-census.test.ts` and the degrade scan (new registry copy), `unbounded-select-census.test.ts` (S9's new `equity_curve` read in `AllocatorExchangeManager`), `holdings-history-reader-census.test.ts` (any new `allocator_holdings` mention), `figure-gate-census.test.ts` and `display-sign-census-misses.test.tsx` (S2's signed Return YTD and the tone gate), `public-truth-census.test.tsx`, `accounttruth-census.test.ts`, `annualization-census.test.ts` (S2's Return YTD is a non-annualized figure, spec says never withheld by the record-length gate). Run all fifteen after the UI PR; grep each for the tokens `computed_at`, `equity_curve`, `allocator_equity_derived`, `bookEquityUsd`, `Allocation equity` before deciding which need an edit.

## C.8 EXPO-02 static scan, verified

At this HEAD `grep -c "allocator_holdings\|value_usd\|notional\|holdingEquityContribution" analytics-service/services/allocator_equity_compose.py` prints `0`, so a zero-count assertion on that file is satisfiable today. For the function-level scan of the new `anchor_basis_for` helper, the analog is the `inspect.getsource` use in `analytics-service/tests/test_allocator_equity_departed.py` (the file `_scan_helpers.py`'s grep also matched; read `inspect.getsource(...)` there before copying, it was located by grep only). Note `job_worker.py` legitimately mentions these tokens elsewhere (the holdings poll consumer at ~7867), so the scan must be function-level for the epilogue, not file-level.

## C.9 Open planner rulings carried by this map (not decided here)

1. `anchor_read_day` rule: one rule (RESEARCH A5) versus CONTEXT's three cases incl. the native BTC realized terminal day (A.2).
2. Arm derivation for a native-unit key (the fourth case), and a `None` `_mark_read_at` (A.2).
3. Whether `key_omissions` is in the backend PR (CONTEXT says yes, "S3 sources from the same compose run"; RESEARCH OQ-2 asks for confirmation; this map follows CONTEXT).
4. `priced_through` for a carried key (CONTEXT resolved: key's own last replayed day; the 288 literal wording gives `L` for every row; reported to the coordinator as an interpretation).
5. Binance live arm named `wallet_only` or left unnamed (affects the Binance key-set pin, RESEARCH OQ-5).
6. G7 ownership (moving `unpriced-whole` and the three failing-key entries into S3 and removing their old mounts), OI-2.
7. `add-allocation.ts` strings and the `percent_allocated` divisor follow G5 or stay (OI-3 of RESEARCH).
8. Whether the glossary `contexts.allocation` text (longer than the `GlossaryEntry` 200-character guidance in its own doc comment) is exempt from the length rule; check the glossary test before writing it.
9. Source of the strategy name for `feeds {strategy name}` (C.3), and a YTD-from-`DailyPoint[]` helper.
10. OI-1, OI-4, OI-5, OI-7, OI-8, OI-10, OI-11, OI-12 of 289-UI-SPEC stay open for the UI plan.
11. A departed key whose `end == L` (terminal in S2 AND a disconnected line in S3) and shared-account sources with no terminal (295): RESEARCH Pitfalls 4 and 5.
