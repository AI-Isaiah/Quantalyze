# Phase 272: OKXARCHIVE - Pattern Map

**Mapped:** 2026-12-09
**Files analyzed:** 22 (13 modified source/doc files, 4 new test files, 1 new script, 4 modified test files counted once each in the table below)
**Analogs found:** 22 / 22 (one new test, the chain-plus-job walk arm, is a composition of two analogs rather than a single exact match)

All analog paths below were checked with `git ls-files` in this worktree and are tracked source. Paths are relative to the repo root; everything Python lives under `analytics-service/`. Anchors cite SYMBOLS (plan-anchor-verify re-resolves them), with line numbers only as a hint measured at this checkout.

## File Classification

| New/Modified File | Role | Data Flow | Closest Analog | Match Quality |
|-------------------|------|-----------|----------------|---------------|
| `analytics-service/services/okx_archive_fills_chain.py` (VROB-02 set edit; VROB-01 `walk_remaining`, spend guard, walk-step-due) | service (best-effort enqueue predicate) | request-response over `compute_jobs` reads, one RPC enqueue | itself: `_chain`, `_counts_toward_cooldown`, `_UNANSWERED_STOP_CLASSES`; fail-closed parser analog `_prior_applies` in `okx_archive_fills.py` | exact |
| `analytics-service/services/okx_archive_fills.py` (`plan_fill_quarters(remaining=)`, `_prepare` cursor read, `info.walk`, docstring) | service (job handler) + pure planner | batch / CRUD (idempotent write of fills) | itself: `plan_fill_quarters`, `_prepare`, `_prior_applies`, `_discover_targets` | exact |
| `analytics-service/services/exchange.py` (`_fetch_raw_trades_okx` clamp WARNING; floor value only if the probe says so) | service (venue reader) | request-response (paged GET) | the sibling `logger.warning(...)` calls inside `_fetch_raw_trades_okx` | exact |
| `analytics-service/services/binance_sync_flags.py` (`OKX_SYNC_FLAG_KEYS`, union carry, venue-scoped clear) | utility (leaf module, pure) | transform | itself: `_TRUE_KEYS`, `_valid`, `carry_binance_sync_flags`, `clear_absent_binance_sync_flags` | exact |
| `analytics-service/services/job_worker.py` (AUDT-01 docstring of `_okx_archive_floor_day`; clear gate `_okx_read`; carry sites already served by the function change) | service (worker) | event-driven (job epilogue) | itself: the `# Phase 253 (SC-3, D-09)` clear block and `_binance_read` | exact |
| `analytics-service/services/analytics_runner.py` (`DataQualityFlags` TypedDict entry) | model (TypedDict) | transform | the `binance_fills_reach_clamped: bool` entry | exact |
| `analytics-service/scripts/okxbegin_probe.py` (NEW) | script (read-only venue probe) | request-response, counts-only output | `analytics-service/scripts/bybitreads_probe.py` (structure) + `scripts/derivegaps_probe.py` (`ReadOnlyRecordingExchange`, `failure_token`) | exact (role + data flow) |
| `analytics-service/tests/test_okxbegin_probe.py` (NEW) | test | request-response | `analytics-service/tests/test_bybitreads_probe.py` | exact |
| `analytics-service/tests/test_okx_archive_fills_chain.py` (modified: VROB-02 arm + binding test; W1-W8) | test | request-response | itself: `TestCooldown`, `TestCooldownClassBinding`, `_World`, `_Query`, `_job_row` | exact |
| `analytics-service/tests/test_okx_archive_fills_job.py` / `test_okx_archive_fills_apply.py` (modified: W9-W13) | test | batch | itself: `_plan(...)` helper, `test_plan_quarters_over_cap_keeps_newest_four`, `world.reclaim` | exact |
| `analytics-service/tests/test_okx_archive_fills_walk.py` (NEW: W14 five quarters across two reads) | test (integration over fakes) | batch | `tests/_okx_archive_fills_fakes.py` (`install`, `World.reclaim`, `World.last_result`, `job`) + the chain test's `_World`/`clock` | role-match (composition) |
| `analytics-service/tests/test_nullanchor_bound.py` (modified: WARNING log arms, floor pin) | test | request-response | itself: `TestOkxBeginStaysInsideTheDocumentedReach`; `caplog` idiom in `test_an_orphan_answer_skips_...` | exact |
| `analytics-service/tests/test_binance_sync_flags.py` (modified: OKX carry/shape/guard arms) | test | transform | itself | exact |
| `analytics-service/tests/test_derive_broker_dailies_dualmode.py` (modified: OKX prestamp + failed-stamp carry) | test | event-driven | itself: `TestStrategyModeBinanceSyncFlagCarry`, `_answer_the_prior_analytics_read` | exact |
| `analytics-service/tests/test_csv_analytics_runner.py` (modified: CSV rebuild carries the OKX flag) | test | transform | itself: `test_binance_sync_flags_are_carried_through_the_rebuild_and_never_promote` | exact |
| `analytics-service/tests/test_binancefills_cursor.py` (modified: OKX clear arms) | test | event-driven | itself: `TestBinanceSyncFlagClearing` | exact |
| `analytics-service/tests/test_okx_archive_floor_readers.py` (NEW: AUDT-01 docstring + AST census) | test (static) | transform | `test_the_allowlist_equals_the_set_of_binance_keys_the_producers_write` in `tests/test_binance_sync_flags.py` (`_first_arg_constants`, `ast.parse`) | role-match |
| `docs/runbooks/okxarchivefills-backfill.md` (sections 1, 2, 14) | docs | n/a | itself | exact |
| `CHANGELOG.md`, `VERSION`, `package.json`, `TODOS.md` (ship step, plan 05) | config / docs | n/a | prior ship entries; project CLAUDE.md "CHANGELOG discipline" | exact |

## Pattern Assignments

### `analytics-service/services/okx_archive_fills_chain.py` (service, request-response)

**Analog:** itself (the edit is local) plus `_prior_applies` in `services/okx_archive_fills.py` for the fail-closed stored-block parser.

**VROB-02 exact edit** (set `_UNANSWERED_STOP_CLASSES`, currently six members). Remove only `"link_expired"`; `TRANSIENT_STOP_CLASSES` in `okx_archive_job.py` is NOT touched, so the job still retries `link_expired` and only an exhausted `failed_final` now counts:
```python
_UNANSWERED_STOP_CLASSES: Final = frozenset(
    {
        "invalid_input",
        "link_expired",          # <- delete this line
        "live_fetch_failed",
        "claim_budget_exceeded",
        "fills_write_failed",
        "fills_count_not_persisted",
    }
)
```
Update the comment above the set and the module docstring bullet that lists `link_expired` among classes that "do not count" (the paragraph that starts "A failure with no named stop...").

**Existing cooldown predicate to extend, not replace** (`_counts_toward_cooldown`):
```python
def _counts_toward_cooldown(row: Mapping[str, Any]) -> bool:
    status = row.get("status")
    if status in _IN_FLIGHT_STATUSES or status == "done":
        return True
    if status == "failed_final":
        last_error = row.get("last_error")
        if not isinstance(last_error, str) or not last_error.startswith(_NAMED_ERROR_PREFIX):
            return False
        stop_class = last_error[len(_NAMED_ERROR_PREFIX):].split(None, 1)
        return bool(stop_class) and stop_class[0] not in _UNANSWERED_STOP_CLASSES
    return False
```

**Read-with-retry query idiom** (copy for the spend-guard read and the widened `_read_recent_jobs`; note the current select is `"status,last_error"` and must grow to `created_at,updated_at,metadata` for the walk):
```python
def _read_recent_jobs() -> list[dict[str, Any]]:
    return rows(
        supabase.table("compute_jobs")
        .select("status,last_error")
        .eq("kind", CHAIN_KIND)
        .in_("api_key_id", sorted(key_ids))
        .eq("metadata->>mode", FILLS_APPLY_MODE)
        .gt("created_at", cutoff)
        .execute()
    )

if any(_counts_toward_cooldown(r) for r in await db_read_with_retry(_read_recent_jobs)):
    return "cooldown"
```
The spend guard needs a read WITHOUT the `metadata->>mode` filter (any `okx_archive_rebuild` mode on any account key) and `gte("updated_at", <today 00:00Z iso>)`; the code and the fakes must use the same `.gte` (the chain test fake has no `gte`, see test notes).

**Pure fail-closed parser to model `walk_remaining` on** (`_prior_applies` in `okx_archive_fills.py`; same shape: `isinstance` ladder, bool-excluding int checks, anything unreadable fails closed):
```python
metadata = job.get("metadata")
progress = metadata.get("member_progress") if isinstance(metadata, Mapping) else None
if progress is None:
    return {}
if not isinstance(progress, Mapping):
    return {yq: spent for yq in quarters}
entries = progress.get("quarters")
...
if isinstance(year, bool) or not isinstance(year, int) or not isinstance(label, str):
    return {yq: spent for yq in quarters}
```
`walk_remaining` must live in the CHAIN module (the fills job already imports the chain: `from services.okx_archive_fills_chain import WRITE_BOUND_MARGIN_MS`; the reverse import is a cycle, and the module docstring already says "This module cannot import the job modules"). The tag format comes from `_quarter_tag` in `okx_archive_job.py` (`f"{year}-{quarter}"`), so the chain parses it with its own `^(\d{4})-(Q[1-4])$` regex.

**Verdicts stay eight** (`CHAIN_VERDICTS`); the new holds return the existing `"cooldown"` and log the reason at INFO. The enqueue payload literal stays `{"p_strategy_id": None, "p_api_key_id": key_id, "p_kind": CHAIN_KIND, "p_metadata": {"mode": FILLS_APPLY_MODE}}` (pinned by `test_enqueued_payload_is_exactly_the_account_free_literal`).

**Docstring edit:** the module docstring's predicate paragraph ("no `fills_apply` job was created in the last 14 days ...") must gain the walk step and the spend guard.

---

### `analytics-service/services/okx_archive_fills.py` (service/job handler, batch)

**Analog:** itself.

**`plan_fill_quarters` change** (add keyword-only `remaining: frozenset[tuple[int, str]] | None = None`; filter in DERIVED mode only, after `derived.sort()`-adjacent assembly and before the cap). Current derived-mode block to modify:
```python
spans: list[dict[str, str]] = []
first_cut_start = _cut_range(*_ARCHIVE_FIRST_QUARTER)[0]
over_cap: tuple[tuple[int, str], ...] = ()
if override is None:
    read = tuple(derived[-MAX_FILLS_QUARTERS:])
    over_cap = tuple(derived[: len(derived) - len(read)])
    reconcile = containing if containing in read else None
    if over_cap:
        spans.append(_span(max(lo, first_cut_start), _cut_range(*read[0])[0], "over_cap"))
```
Trap: when `remaining` is set and `D ∩ remaining` is empty, `read` is `()` and `_cut_range(*read[0])` is only reached under `if over_cap:` so it is safe, but the `unreachable_from` / `current` code below still runs: add the arm for it (W10). An override (`quarters`) must ignore `remaining` and keep `over_cap == ()` (W11).

**`_prepare` cursor read** (copy the account-key idiom already built inside `_discover_targets`, which currently returns `(targets, skipped)` and has no caller outside the module, so widening its return to include `key_ids` is safe):
```python
account_keys = {str(r.get("id")): r for r in rows(await db_execute(_load_account_keys))}
if not account_keys:
    return (), 0
key_ids = sorted(account_keys)
```
`_prepare` already uses `db_execute` + `rows`, the `_archive_job._wall_ms()` / `_archive_job._utc_today()` clocks and seeds `result["info"]`:
```python
result["info"] = {
    "outcome": None,
    "floor_day": _utc_day(floor_ms),
    "write_bound_day": _utc_day(write_bound_ms),
    "unread_spans": spans,
    "over_cap_quarters": [_quarter_tag(y, q) for (y, q) in plan.over_cap],
    "targets_skipped_disconnected": skipped,
    "bal_chain": None,
}
```
Add `"walk": "fresh" | "continued" | "finished"` here (closed vocabulary, tiny: the metadata CHECK is 8192 octets and PROD jobs measured about 4.9 KB).

**`finished` exit** reuses the existing no-read exit in `run_okx_archive_fills_job` (no key decrypted, no OKX call):
```python
if not prepared.plan.read:
    # Nothing to read: no key is decrypted, no client built, OKX is not called.
    result["info"]["outcome"] = "nothing_to_read"
    json.dumps(result)
    await _write_result(supabase, job, result)
    return DispatchResult(outcome=DispatchOutcome.DONE)
```
Result stamp the walk reads back (same function, DONE path): `"applied" if prepared.inp.mode == "fills_apply" else "read_complete"`.

**Docstring edit:** the module docstring paragraph beginning `**Known gap ``259-ARCHIVE-QUARTER-CAP``.**` ends with "Quarter-walking is not built here." That sentence and "The automatic chain never walks back through them" must be rewritten. The constant comment above `MAX_FILLS_QUARTERS` also names the gap.

---

### `analytics-service/services/exchange.py` (service, request-response) — clamp WARNING (TODO-03)

**Analog:** the sibling warning in the same function and the module logger (`logger = logging.getLogger("quantalyze.analytics")`).

**Current clamp** (`_fetch_raw_trades_okx`):
```python
if since_ms is not None:
    begin_floor_ms = _okx_fills_begin_floor_ms(_now_ms())
    if since_ms < begin_floor_ms:
        _record_dq_flag("okx_fills_reach_clamped", True)
        since_ms = begin_floor_ms
```
**Sibling warning idiom to copy** (same function, page-cap branch; `%d`-style lazy args, integers only, no venue text):
```python
logger.warning(
    "OKX fills: pagination hit page cap for instType=%s; "
    "possible truncation (sync_truncated_okx)", inst_type,
)
```
New line goes before `since_ms = begin_floor_ms`, logging the two ints, wording neutral because a held daily cursor makes it recur. The floor function itself, `_okx_fills_begin_floor_ms`, is the ONE place to move the value if the probe says so; its docstring comment block above it (the `#:` lines) must then be rewritten with the measurement.

---

### `analytics-service/services/binance_sync_flags.py` (utility, transform) — OKX allowlist

**Analog:** itself (the Binance tuples and `_valid`).

**Excerpt to copy and mirror:**
```python
_TRUE_KEYS: Final[tuple[str, ...]] = (
    "binance_fills_reach_clamped",
    "binance_fill_cursor_advance_plus1",
    "binance_stop_below_cursor",
)
BINANCE_SYNC_FLAG_KEYS: Final[tuple[str, ...]] = (
    *_TRUE_KEYS, *_SYMBOL_COUNT_KEYS, *_NON_NEGATIVE_INT_KEYS,
)

def _valid(key: str, value: object) -> bool:
    if key in _TRUE_KEYS:
        return value is True
    ...
    return False

def carry_binance_sync_flags(flags: object) -> dict[str, Any]:
    if not isinstance(flags, dict):
        return {}
    return {
        key: copy.deepcopy(flags[key])
        for key in BINANCE_SYNC_FLAG_KEYS
        if key in flags and _valid(key, flags[key])
    }

def clear_absent_binance_sync_flags(existing, fresh) -> bool:
    cleared = False
    for key in BINANCE_SYNC_FLAG_KEYS:
        if key in existing and key not in fresh:
            existing.pop(key)
            cleared = True
    return cleared
```
**Pattern:** add `OKX_SYNC_FLAG_KEYS: Final[tuple[str, ...]] = ("okx_fills_reach_clamped",)` as a SEPARATE tuple; `BINANCE_SYNC_FLAG_KEYS` stays at nine (two pinned tests: `test_the_fixture_names_exactly_the_nine_allowlisted_keys` asserts `len == 9`; `test_the_allowlist_equals_the_set_of_binance_keys_the_producers_write` filters producers by `startswith("binance_")`). `carry_binance_sync_flags` iterates the union (this one change covers the derive prestamp, the derive failed stamp, the CSV rebuild carry and the three runner failure writers, because they all call `carry_binance_sync_flags` / `read_binance_sync_flags`).

**TRAP the research did not call out (planner must handle):** `clear_absent_binance_sync_flags` today iterates ALL allowlisted keys. If it iterates the union and the epilogue gate becomes `(_binance_read or _okx_read)`, an OKX read would pop Binance keys and a Binance read would pop the OKX key. The existing arm `test_an_okx_sync_keeps_the_binance_keys` (`tests/test_binancefills_cursor.py`) pins the first; the plan's `test_a_binance_key_never_clears_via_the_okx_gate` pins the second. So the clear must be venue-scoped: either a `keys` parameter on the clear function (default `BINANCE_SYNC_FLAG_KEYS` so every existing caller and test is unchanged) or a second `clear_absent_okx_sync_flags`. Carry stays on the union. Update the module docstring ("Nine keys", "NONE OF THE NINE KEYS IS A WARNING") accordingly.

---

### `analytics-service/services/job_worker.py` (service, event-driven) — clear gate + AUDT-01 docstring

**Analog:** itself.

**Clear gate to widen** (the `# Phase 253 (SC-3, D-09)` block in `run_sync_trades_job`'s epilogue):
```python
binance_flags_cleared = False
if (
    _binance_read
    and not phase2_failed
    and not _fills_read_skipped
    and not flag_load_failed
):
    binance_flags_cleared = clear_absent_binance_sync_flags(
        existing_flags, public_dq_flags
    )
```
Add a sibling `_okx_read` boolean: initialised beside `_binance_read = False`, set in the `elif ctx.key_row.get("exchange") == "okx":` branch that sets `_reach_anchor_ms` (symbol `OKX_FILLS_REACH_DAYS`), and reset where `_binance_read = False` is reset on the orphan path (`_bound_orphaned = True ... _binance_read = False`). Whatever consumes `binance_flags_cleared` (the `elif binance_flags_cleared:` write-needed branch further down the epilogue; the F3 neuter in the Binance tests) must also consume the OKX clear result. `public_dq_flags` is what the sync raised, so a clean OKX read lacks `okx_fills_reach_clamped` and the key is popped.

**Other carry sites (no edit, covered by the function change, but each needs an arm):** the derive strategy-mode prestamp `_prestamp_flags.update(carry_binance_sync_flags(_prior_analytics_row.get("data_quality_flags") if isinstance(_prior_analytics_row, dict) else None))`, and the derive failed stamp `_derive_failed_flags = {"csv_source": True, **read_binance_sync_flags(ctx.supabase, strategy_id)}`.

**AUDT-01 docstring (docstring only; no behaviour change).** Current function:
```python
def _okx_archive_floor_day(now_utc: datetime) -> str:
    """263 WR-01: the first UTC day the OKX bills archive is documented to serve in full, as an ISO day.
    ...The rule is ``_okx_fills_begin_floor_ms``'s (now minus three calendar months plus one day, so the day is
    served from its first instant). Only ``okx_zero_lead`` reads it."""
    floor_ms = exchange_module._okx_fills_begin_floor_ms(int(now_utc.timestamp() * 1000))
    return datetime.fromtimestamp(floor_ms // 1000, tz=timezone.utc).date().isoformat()
```
Readers to name (RESEARCH "Readers" table, anchors by symbol): (1) the `okx_zero_lead(...)` call (`_okx_archive_floor_day(_lead_now)`); (2) the `_okx_archive_floor: str | None = (_okx_archive_floor_day(_utc_now()) if venue == "okx" else None)` assignment, which is the OKX write floor and the coin floor (`_okx_write_floor`, `coin_floor=_okx_archive_floor`); (3) the covered-from check `if venue == "okx" and _covered_from <= _okx_archive_floor_day(_utc_now())`; (4) the name imported into `services/okx_archive_job.py`; (5) `flow_window_first_day=(None if floor is None else max(floor.date().isoformat(), _okx_archive_floor_day(now_utc)))` in the archive job seam. Re-grep before writing: `grep -n "_okx_archive_floor_day" services/*.py scripts/*.py routers/*.py`.

**P1 coupling (BLOCKING if the probe moves the fills floor):** `_okx_archive_floor_day` calls `_okx_fills_begin_floor_ms`, so changing the fills floor silently moves all five bills readers. CONTEXT's autonomous ruling is "No: the bills floor keeps its current rule". If the floor moves, move the OLD arithmetic into a second named function (for example `_okx_calendar_floor_ms`) that `_okx_archive_floor_day` calls, and add an arm pinning both at hand-typed dates. Tests patch the NAME in two places (`services.job_worker._okx_archive_floor_day` and `okx_archive_job._okx_archive_floor_day`), so no existing arm would notice drift.

---

### `analytics-service/services/analytics_runner.py` (model, TypedDict)

**Analog:** the existing entry in `DataQualityFlags` (class field block with the `# Phase 253` comment):
```python
binance_fills_reach_clamped: bool
binance_fill_cursor_advance_plus1: bool
binance_stop_below_cursor: bool
binance_partial_symbol_count: int
```
Add `okx_fills_reach_clamped: bool` beside them with a one-line comment. The carry loop assigns with `# type: ignore[literal-required]`:
```python
for _binance_key, _binance_value in carry_binance_sync_flags(existing_flags).items():
    data_quality_flags[_binance_key] = _binance_value  # type: ignore[literal-required]
```
No edit needed there; the three failure writers use `**read_binance_sync_flags(supabase, strategy_id)` (insufficient-history stamp `_mark_failed`, truncated, config-failed) and are covered by the function change. Update the surrounding block comment ("Carried by run_csv_strategy_analytics ... cleared by the next Binance sync") to mention OKX. mypy strict is a CI gate on `services/` only (not `scripts/`, not `tests/`).

---

### `analytics-service/scripts/okxbegin_probe.py` (NEW; script, request-response, counts-only)

**Analog:** `analytics-service/scripts/bybitreads_probe.py` (whole structure) with `scripts/derivegaps_probe.py` and `scripts/walletoffset_probe.py` supplying the read-only classes.

**Imports pattern** (bybitreads, trim to what the OKX probe needs):
```python
from scripts.bybit_upnl_probe import FIELD_ABSENT, sig3
from scripts.derivegaps_probe import (
    UNMEASURABLE_REASONS,
    ReadOnlyRecordingExchange,
    failure_token,
)
from scripts.deribit_ground_truth import assert_sanitized
from scripts.walletoffset_probe import ReadOnlySupabase
from services.allocator_equity_derive import eligible_key_predicate
```
Venue-facing constants to import from the repo rather than re-typing: `_OKX_FILL_INST_TYPES` (`("SWAP", "FUTURES", "SPOT", "MARGIN")`) and `_okx_fills_begin_floor_ms` from `services.exchange`. Per the bybitreads precedent the probe calls the venue method directly (`private_get_trade_fills_history`), NOT the repo reader.

**Read-only guarantees (copy verbatim as the mechanism):**
- `ReadOnlySupabase(get_supabase())` (select only; `rpc` and every write name is `AttributeError`).
- `_section_view(client, ceiling)` returning `ReadOnlyRecordingExchange(client, ceiling)`; `__getattr__` resolves only `_READ_METHODS` or names starting with `_GET_PREFIXES` (`"private_get_"` is the one needed) and raises `CallCeilingReached` past the ceiling BEFORE the inner call. One view per shape, each with its own ceiling (bybitreads has `A_LEGACY_CEILING`, `A_WINDOWED_CEILING`, ... as module constants "not Final so a test can lower them").

**Closed vocabulary + the only path to stdout:**
```python
def validate_record(record: Mapping[str, Any]) -> None:
    ...
    _check_keys("record", record, want)
    for key, check in validators.items():
        if not check(record[key]):
            raise ValueError(f"record.{key}: value outside the declared vocabulary")
    assert_sanitized(dict(record))

def emit_record(record: Mapping[str, Any]) -> str:
    validate_record(record)
    return json.dumps(record, sort_keys=True, separators=(",", ":"), allow_nan=False)
```
Plus `KEY_RECORD_KEYS` / `SUMMARY_RECORD_KEYS` tuples, `_KEY_VALIDATORS` dict (helpers `_is_count`, `_is_bool`, `_is_one_of(allowed)`, `_is_token_or_absent`, `_is_str_matching(_DATE_RE)`), `_key_record(label, ...)` that defaults every reading to `FIELD_ABSENT` and `measured` False, `_unmeasured_record`.

**Page-walk pattern** (adapt `_walk_query` + `_result_page`; OKX shape is `{"data": [...]}` and the cursor is `after=<last billId>` with `begin` sent on EVERY page of the begin shapes; mirror the live reader `_fetch_raw_trades_okx_inst_type`: `params = {"instType": inst_type, "limit": "100"}`, `if cursor: params["after"] = cursor`, `if since_ms: params["begin"] = str(since_ms)`, stop on an empty page or `len(data) < 100`). Malformed replies RAISE (never read as an empty natural end):
```python
def _result_page(reply: Any) -> tuple[list[dict[str, Any]], str]:
    result = reply.get("result") if isinstance(reply, dict) else None
    if not isinstance(result, dict) or not isinstance(result.get("list"), list):
        raise ValueError("reply has no result.list")  # no venue text
```
**Total decision function** (copy the `trade_window_verdict` posture): a pure `floor_verdict(...)` returning one token from a closed tuple, total over its inputs, with "a quiet window never reads as a pass" (`undecided`). RESEARCH "Decision table" rows 1-6 are its spec; every row is a parametrized test row.

**Run and exit codes** (copy `run()`, `_read_one_key`, `deploy_fingerprint`, `main` shape): decrypt inside the worker only (`from services.encryption import decrypt_credentials, get_kek`; `from services.job_worker import _make_exchange_client`; `aclose_exchange` in `finally`), labels `k1..kN`, `eligible_key_predicate(key_row)`, exit 0 only when every eligible key is measured, informative and no section failed (an `informative: false` run exits 1), `logging.disable(logging.CRITICAL)`, and `print(f"failed: {type(exc).__name__}", file=sys.stderr)` (TYPE only). The `deploy_fingerprint()` returns one line beginning with the probe name and the sizes of the record tuples; the test literal must move in the same commit as any vocabulary change.

---

### `analytics-service/tests/test_okxbegin_probe.py` (NEW; test)

**Analog:** `tests/test_bybitreads_probe.py`. Copy these arm families and names (the tests are the proof the probe can fail):
- tracer + verdict table total over inputs (`test_trade_window_verdict_is_total_over_its_inputs` style, every cell a param row);
- a fake venue built by subclassing the ccxt async class (`class _FakeBybit(ccxt_async.bybit)` -> an OKX equivalent that answers `private_get_trade_fills_history` by the venue's own rules: descending order, `after` = older than billId, `limit` max 100; model the rule in the fake so the verdict is not the probe agreeing with itself);
- redaction: `test_a_planted_amount_never_reaches_stdout` (planted `_PLANTED_AMOUNT = 98765.4321` and `_VENUE_MESSAGE`), `test_emit_record_refuses_an_undeclared_key_by_path_not_value`, `test_emit_record_refuses_a_value_outside_the_vocabulary_by_path`;
- read-only (copy verbatim, swap the inner class's GET name):
```python
_WRITE_NAMES = (
    r"private_post_|create_order|cancel_order|withdraw\(|transfer\(|\.insert\(|\.upsert\(|"
    r"\.delete\(|\.rpc\(|enqueue"
)
def test_the_probe_source_names_no_write_method() -> None:
    assert re.search(_WRITE_NAMES, _PROBE_SRC) is None
def test_the_write_name_pin_can_fail() -> None:
    assert re.search(_WRITE_NAMES, "await exchange.private_post_trade_order(params)") is not None
```
with `_PROBE_SRC = Path(bp.__file__).read_text(encoding="utf-8")`, `test_the_view_refuses_write_methods`, `test_the_view_counts_a_get_and_refuses_the_call_past_its_ceiling`;
- `test_deploy_fingerprint_is_one_line_and_moves_with_the_vocabulary` (literal line asserted, monkeypatch a new key to prove it moves);
- `test_main_prints_the_exception_type_only_on_a_run_level_failure` (needs `logging.disable(logging.NOTSET)` in `finally`);
- the autouse fixture `get_and_clear_last_dq_flags()`.
Caution: the `_WRITE_NAMES` pin matches the string `enqueue` anywhere in the probe file, so the probe's own prose must not use the word.

---

### `analytics-service/tests/test_okx_archive_fills_chain.py` (modified)

**Analog:** itself. Fixtures to reuse: `NOW_MS = 1795780800000` (2026-11-27T12:00Z), `ANCHOR_OLD`, `FILL_3_DAYS_AFTER_ANCHOR`, `CREATED_1_DAY/3_DAYS/15_DAYS`, `_World`, `_call(world, key_row)`, `clock` fixture (patches `services.exchange._now_ms`), `ARCHIVE_ENQUEUE`.

**Gaps to fix first (verified):** `_Query` has `eq`, `in_`, `gt`, `order`, `limit` but NO `gte`; `_job_row(status, *, api_key_id, mode, created_at, last_error)` builds `"metadata": {"mode": mode}` with no `updated_at` and no result block. Extend `_job_row` with optional `updated_at` and `progress`/`metadata` (default behaviour unchanged so existing arms stay byte-identical), add a `gte` to `_Query` using the same `datetime.fromisoformat` comparison as `gt`.
```python
def gt(self, col: str, val: Any) -> "_Query":
    self._filters.append(("gt", col, val))
    return self
...
if kind == "gt":
    if not isinstance(got, str) or not (
        datetime.fromisoformat(got) > datetime.fromisoformat(val)
    ):
        return False
```
Note `order()` sorts by `str(r[col])`, so any new ordered column must be an ISO string.

**VROB-02 RED arm.** The five-class parametrized comprehension inside `test_cooldown_rules` currently ends with `"link_expired"` expecting `"enqueued"`:
```python
*(
    pytest.param(
        _job_row("failed_final", last_error=f"okx_archive_rebuild: {stop} step=write"),
        "enqueued",
        id=f"exhausted_transient_{stop}_rechains",
    )
    for stop in ("claim_budget_exceeded", "link_expired", "live_fetch_failed",
                 "fills_write_failed", "fills_count_not_persisted")
)
```
Pull `"link_expired"` out of the tuple and add a standalone param `id="exhausted_link_expired_holds_the_cooldown"` expecting `"cooldown"`. On the current set the chain returns `"enqueued"` for that row, so it is RED with that id.

**Binding test to update** (`TestCooldownClassBinding.test_cooldown_unanswered_classes_bind_the_job_sets`):
```python
transient = (
    okx_archive_job.TRANSIENT_STOP_CLASSES | okx_archive_fills.FILLS_TRANSIENT_STOP_CLASSES
)
assert chain_module._UNANSWERED_STOP_CLASSES == transient | {"invalid_input"}
```
becomes `== (transient - {"link_expired"}) | {"invalid_input"}`, with the docstring giving the why (an exhausted dead link is OKX's answer, not a partial write a retry can resume).

**Existing arms the walk must not break:** `("cooldown", ... jobs=[_job_row("done")])` in `VERDICT_CASES` and `test_cooldown_counts_sibling_key_apply` rely on a `done` row with NO result block meaning "cooldown" (W7: malformed or absent block fails closed). `test_cooldown_ignores_calibrate` stays (mode filter in the query; W8).

**Neuter header convention** for the new arms: a `NEUTER (PROOF-01 ...)` comment listing the edit and the arm that goes RED (see the module docstring of this file and `tests/test_binance_sync_flags.py`).

---

### `analytics-service/tests/test_okx_archive_fills_job.py` and `test_okx_archive_fills_apply.py` (modified; W9-W13)

**Analog:** `_plan(...)` helper and `test_plan_quarters_over_cap_keeps_newest_four` in `test_okx_archive_fills_job.py`:
```python
def _plan(anchor_ms, *, now_ms=fx.NOW_MS, today=TODAY_DATE, override=None) -> Any:
    floor_ms = exchange_module._okx_fills_begin_floor_ms(now_ms)
    return plan_fill_quarters(
        anchor_ms, write_bound_ms=floor_ms + 86_400_000, floor_ms=floor_ms, today=today, override=override,
    )
...
plan = _plan([1736899200000])  # 2025-01-15
assert plan.read == ((2025, "Q4"), (2026, "Q1"), (2026, "Q2"), (2026, "Q3"))
assert plan.over_cap == ((2025, "Q1"), (2025, "Q2"), (2025, "Q3"))
```
Extend `_plan` with an optional `remaining` passed through; W9 asserts reading four older quarters with `remaining` set, and byte-identical results with `remaining=None`. Through-the-handler arms follow `test_plan_quarters_over_cap_tags_reach_the_result` (`_setup(monkeypatch, anchor_day=...)`, `dispatch(fk.job({"mode": "fills_apply"}, ...))`, `world.last_result()["info"]`). W10 asserts `info.outcome == "nothing_to_read"`, `info.walk == "finished"`, `world.all_calls == []` (no `private_*`) and `world.decrypts == 0`. W12 asserts `world.calls_of(APPLY) <= MAX_FILLS_QUARTERS * FILLS_MAX_APPLIES_PER_QUARTER` and a constant arm `== 8 and <= 12`. W13: `len(json.dumps(world.last_result())) < 8192` with headroom on the largest existing fixture.

---

### `analytics-service/tests/test_okx_archive_fills_walk.py` (NEW; W14)

**Analog (composition):** `tests/_okx_archive_fills_fakes.py` for the job half and `test_okx_archive_fills_chain.py`'s `_World`/`clock` for the chain half. There is no existing test that runs both halves; this is the Wave-0 gap.

**Job-half excerpts:**
```python
def install(monkeypatch, *, keys, strategies, daily_returns, trades, compute_jobs=(), now_ms, today) -> World:
    ...
    monkeypatch.setattr(okx_archive_job, "_utc_today", lambda: today)
    monkeypatch.setattr(okx_archive_job, "_wall_ms", lambda: now_ms)
    monkeypatch.setattr(okx_archive_job, "download_archive_csv", world.download)
    monkeypatch.setattr(okx_archive_job, "_sleep", world.sleep)
    return world

def reclaim(self, job):   # World.reclaim: "the job as the NEXT claim sees it"
    progress = self.last_result()
    metadata = {**job["metadata"], "member_progress": progress}
    return {**job, "metadata": metadata}
```
`World.csv_by_quarter` (`"2026Q2" -> bytes`) serves a per-quarter CSV; five quarters (2025Q3, 2025Q4, 2026Q1, 2026Q2, 2026Q3) need five entries. Materialize the finished step as a `compute_jobs` row (`status "done"`, `metadata = {"mode": "fills_apply", "member_progress": world.last_result()}`, `created_at`, `updated_at`) into `world.supabase.tables["compute_jobs"]`. The job fake `Query` already supports `eq`, `in_`, `gt`, `gte`, `lt`, `order`, `limit` and `metadata->>mode` (via `_column`), so the in-claim cursor read works against it.

**Two clocks (Pitfall P10):** the chain reads `services.exchange._now_ms`; the job reads `okx_archive_job._wall_ms` / `_utc_today`. The two-read arm must advance BOTH to the next UTC day for step 2, and the same-UTC-day chain call must return `"cooldown"`. Chain half uses the real `chain_okx_archive_fills(supabase, key_row, strategy_id)` against the same `world.supabase` (needs `csv_daily_returns`, `trades`, `api_keys`, `compute_jobs` tables in the shared fake; the job fake's table set already has all four) and captures the `enqueue_compute_job` rpc (`FakeSupabase.rpc` records `(name, params)` in `.rpcs`).

---

### `analytics-service/tests/test_nullanchor_bound.py` (modified: WARNING arms + floor pin)

**Analog:** `class TestOkxBeginStaysInsideTheDocumentedReach` (same file) and the `caplog` idiom at `test_an_orphan_answer_skips_the_read_the_store_and_the_epilogue_write`.

**Drive the real reader** (existing arm to sit beside):
```python
async def test_the_flag_is_set_only_when_the_clamp_raises_the_start(self) -> None:
    for seed, clamped in (
        (REACH_ANCHOR_MS["okx"], True),
        (NOW_MS - 10 * _DAY_MS, False),
        (None, False),
    ):
        ex.get_and_clear_last_dq_flags()
        await ex._fetch_raw_trades_okx(_begin_capturing_okx_exchange(), seed)
        flags = ex.get_and_clear_last_dq_flags()
        assert flags.get("okx_fills_reach_clamped") is (True if clamped else None), (...)
```
**Log assertion idiom:**
```python
with caplog.at_level(logging.WARNING, logger="quantalyze.analytics"):
    await ex._fetch_raw_trades_okx(_begin_capturing_okx_exchange(), REACH_ANCHOR_MS["okx"])
clamp = [r.getMessage() for r in caplog.records if "okx_fills_reach_clamped" in r.getMessage()]
assert len(clamp) == 1
```
(Logger name `"quantalyze.analytics"` matches `services/exchange.py`; `_WARNING_LOGGER` in `tests/test_binancefills_cursor.py` names the WORKER logger `quantalyze.analytics.job_worker`, so pass the exchange logger name explicitly.) Two arms: clamped seed logs exactly one record; in-reach seed and `None` seed log none. Hand-typed pins in this file for the floor: `NOW_MS = 1784116800000  # 2026-07-15T12:00:00Z`, `REACH_ANCHOR_MS["okx"] = 1776081600000`, and the parametrized `test_the_floor_is_three_calendar_months_plus_one_day` rows (`now_iso`, `floor_iso`, converted via `round(datetime.fromisoformat(...).timestamp() * 1000)`). The new `test_the_floor_is_pinned_to_the_probed_edge` is added next to them with the probe's run date, edge age and both epoch ms typed by hand (never computed by the code under test).

---

### `analytics-service/tests/test_binance_sync_flags.py` (modified)

**Analog:** itself. Existing shape arms to mirror for the OKX key:
```python
@pytest.mark.parametrize("key", _TRUE_KEYS)
@pytest.mark.parametrize("bad", [False, 1, "x", None, ["x"], {}])
def test_a_true_only_key_rejects_anything_but_true(key: str, bad: object) -> None:
    assert carry_binance_sync_flags({key: bad}) == {}
```
Add `test_okx_flag_is_carried_with_its_shape` and `test_okx_flag_only_true_is_carried` the same way. Leave `_VALID` (nine keys) and the producers-equal-allowlist AST scan untouched; add a separate OKX parity scan using the same helper `_first_arg_constants(exchange_tree, "_record_dq_flag")` filtered by `startswith("okx_")` and compared with `set(OKX_SYNC_FLAG_KEYS)` ONLY if every `okx_*` producer key is meant to be carried (`sync_truncated_okx` and `sync_truncated_okx_pages` are okx-named producers that must NOT be carried, so filter by exact name rather than prefix). The guard-key arm to extend lives in `test_derive_broker_dailies_dualmode.py`:
```python
guards = set(NAV_TWR_GUARD_KEYS) | set(ALLOCATED_CAPITAL_GUARD_KEYS)
assert not guards & set(BINANCE_SYNC_FLAG_KEYS)   # add: and not guards & set(OKX_SYNC_FLAG_KEYS)
```

---

### `analytics-service/tests/test_derive_broker_dailies_dualmode.py` (modified)

**Analog:** `class TestStrategyModeBinanceSyncFlagCarry` and helper `_answer_the_prior_analytics_read(ctx, answer)`. Copy `_derive` and `_derive_failed` with `key_row={"id": "key-c", "exchange": "okx", "user_id": "user-1"}` and `_SYNC_KEYS = {"okx_fills_reach_clamped": True}`. Copied arms:
```python
(prestamp,) = [u[1] for u in capture["upserts"] if u[0] == "strategy_analytics"]
assert prestamp["data_quality_flags"]["okx_fills_reach_clamped"] is True
...
assert stamp["data_quality_flags"] == {"csv_source": True, **_SYNC_KEYS}   # failed stamp
```
Header neuter convention (`# NEUTER (PROOF-01; ...) F1 delete the _prestamp_flags.update(carry_binance_sync_flags(...)) statement`) applies.

### `analytics-service/tests/test_csv_analytics_runner.py` (modified)

**Analog:** `test_binance_sync_flags_are_carried_through_the_rebuild_and_never_promote`:
```python
payload, _spy, _bench = await _run_with_flags({"csv_source": True, **_BINANCE_SYNC_FLAGS})
dq = payload["data_quality_flags"]
assert dq.get("binance_stop_below_cursor") is True, (...)
assert payload["computation_status"] == "complete"
assert payload["computation_warned"] is False
```
Add the OKX twin (`test_the_csv_rebuild_carries_the_okx_flag`). This arm is load-bearing: the chained `derive_broker_dailies` prestamp is followed by `run_csv_strategy_analytics`, which rebuilds the column wholesale, so a prestamp-only test proves half.

### `analytics-service/tests/test_binancefills_cursor.py` (modified)

**Analog:** `class TestBinanceSyncFlagClearing` (`_run_one`, `_make_supabase(trades_rows=DEFAULT_TRADES, flags=shared)`, `_run_job(supabase=..., column=CURSOR_BEHIND_TS, exchange="okx", raw_fills=[...], fills_flags={...}, raw_error=...)`). Copy: `test_a_raised_binance_read_keeps_the_keys_run_one_wrote` -> `test_a_raised_okx_read_keeps_it` (`raw_error=RuntimeError(...)`); `test_a_clean_binance_sync_removes_the_keys...` -> `test_a_clean_okx_read_clears_the_flag`; `test_an_okx_sync_keeps_the_binance_keys` stays untouched and is the guard for the venue-scoped clear (see the TRAP under `binance_sync_flags.py`); add `test_a_binance_key_never_clears_via_the_okx_gate`. Note `_run_job` for OKX must put `okx_fills_reach_clamped` on `shared` first via `fills_flags={"okx_fills_reach_clamped": True}` on a "run one".

---

### `analytics-service/tests/test_okx_archive_floor_readers.py` (NEW; AUDT-01)

**Analog:** the AST-scan helpers in `tests/test_binance_sync_flags.py`:
```python
_SERVICES = Path(__file__).resolve().parent.parent / "services"
exchange_tree = ast.parse((_SERVICES / "exchange.py").read_text())
...
assert produced, "the scan found no producer: it has gone blind"
```
Two arms: `test_okx_archive_floor_day_docstring_names_every_reader` (`jw._okx_archive_floor_day.__doc__` contains each reader name and does NOT contain "Only `okx_zero_lead` reads it") and `test_every_reader_of_okx_archive_floor_day_is_named` (walk `ast` over `services/*.py`, collect `Name`/`Attribute` references to `_okx_archive_floor_day` outside its own `def`, compare the per-file set with a documented set; include the non-blindness assert). The per-file granularity is the right unit because rows 1-3 are all in `job_worker.py`, so the census cannot tell them apart; pin counts per file, or name each reader by its enclosing function via `ast.FunctionDef` ancestry.

---

## Shared Patterns

### Fail-closed parsing of a stored result block
**Source:** `_prior_applies` in `analytics-service/services/okx_archive_fills.py` (and its "A budget that cannot be evaluated must never read as unspent" docstring).
**Apply to:** `walk_remaining` in the chain, and the in-claim cursor read in `_prepare`. Any shape that is not exactly the stored one reads as "no cursor", and in the chain "no cursor" means the cooldown HOLDS.

### Never carry state in the enqueue metadata; derive in-claim
**Source:** the module docstring of `okx_archive_fills_chain.py` ("The enqueue carries ``{"mode": "fills_apply"}`` and nothing else ... because the per-api_key in-flight dedupe drops new metadata and the job derives both in-claim") and `ARCHIVE_ENQUEUE` in the chain test.
**Apply to:** VROB-01. A `quarters` list in metadata would put the job in override mode, where `plan_fill_quarters` sets `over_cap = ()` and the walk loses its cursor.

### DB read idioms
**Source:** `from services.db import db_execute, db_read_with_retry, rows` (chain); `db_execute` + `rows` (fills job).
**Apply to:** every new `compute_jobs` read; chain reads go through `db_read_with_retry`, job reads through `db_execute`.

### Logging (no venue text, ids or amounts)
**Source:** `logger.warning("OKX fills: pagination hit page cap for instType=%s; possible truncation (sync_truncated_okx)", inst_type)` in `exchange.py`; chain `logger.info("okx archive fills chain: strategy %s verdict %s", strategy_id, verdict)`.
**Apply to:** the clamp WARNING (two ints), the spend-guard and walk-not-due INFO reasons, and every probe line.

### Data-quality flags are flags, never warnings
**Source:** `NAV_TWR_GUARD_KEYS`, `ALLOCATED_CAPITAL_GUARD_KEYS` (imported in the derive carry test); the `binance_sync_flags.py` module docstring ("NONE OF THE NINE KEYS IS A WARNING").
**Apply to:** `okx_fills_reach_clamped`: constant boolean `True`, no symbol or account in the name, on an anon-readable column.

### PROOF-01 neuter -> RED -> byte-restore -> GREEN
**Source:** NEUTER header comments in `tests/test_binance_sync_flags.py`, `tests/test_derive_broker_dailies_dualmode.py`, `tests/test_csv_analytics_runner.py`, `tests/test_binancefills_cursor.py`, and the module docstring of `tests/test_okx_archive_fills_chain.py`.
**Apply to:** every gate in this phase. Recipe: `cp file $SCRATCH/file.bak`, apply the neuter, run the named arm and record the RED line, `cp $SCRATCH/file.bak file && cmp file $SCRATCH/file.bak`, run GREEN; never `git checkout/restore/stash`. Candidate neuters per gate are listed in RESEARCH "PROOF-01".

### Verification commands (cwd `analytics-service/`)
Main checkout venv: `/Users/helios-mammut/claude-projects/quantalyze/analytics-service/.venv/bin/python`. Quick: `-m pytest tests/test_okx_archive_fills_chain.py tests/test_okx_archive_fills_job.py tests/test_okx_archive_fills_apply.py -q -p no:cacheprovider`. Type gate: `-m mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py`. Always `grep -a`; never `importlib.reload` in tests.

## No Analog Found

| File / Piece | Role | Data Flow | Reason |
|--------------|------|-----------|--------|
| The Railway start-command swap procedure (plan 05 checkpoint) | ops procedure | n/a | Not code. Precedents are plan docs, not source: `.planning/milestones/v1.22-phases/231-*` plan 02 Task 3, `186-*` plan 04 Task 1, `184-*` plan 04. Cite those, not 251 (RESEARCH: 251 recorded no Railway probe). Never `railway ssh`, never read Railway variables, check for the `IMPORT<N>` log line (the first wrapper redeploy can be a no-op, P11). |
| A test that runs the real chain AND the real job on one shared fake DB | integration test | batch | Neither fake materializes an enqueued row today (`tests/test_okx_archive_fills_walk.py` is new). Compose the two analogs above; budget time for the shared-table harness. |
| Spend guard keyed on UTC date of `compute_jobs.updated_at` | chain rule | request-response | No existing "once per UTC day per account" rule in the repo to copy; the cooldown is a rolling window on `created_at`. The design is in RESEARCH Pattern 2 (`updated_at` is maintained by `compute_jobs_set_updated_at_trigger`). |

## Metadata

**Analog search scope:** `analytics-service/services/`, `analytics-service/scripts/`, `analytics-service/tests/`, `docs/runbooks/`
**Files read:** 272-CONTEXT.md, 272-RESEARCH.md (full), `okx_archive_fills_chain.py` (full), `okx_archive_fills.py` (targets, plan, `_prepare`, handler tail), `binance_sync_flags.py` (full), `exchange.py` (floor, clamp, inst-type pager), `job_worker.py` (clear block, `_okx_archive_floor_day`, derive carry/failed stamp), `analytics_runner.py` (TypedDict, carry, failure stamp), `bybitreads_probe.py` (header, record validators, walk, run, fingerprint), `derivegaps_probe.py` (`ReadOnlyRecordingExchange`, `failure_token`), `walletoffset_probe.py` (`ReadOnlySupabase`), and the test files named above
**Pattern extraction date:** 2026-12-09
