# Phase 270: SWITCHEDKEYS - Pattern Map

**Mapped:** 2026-12-07
**Files analyzed:** 8 (1 source edit, 2 new test files, 2 test edits, 3 ship-PR ledger edits)
**Analogs found:** 8 / 8 (one partial: the fake queue has no repo analog)

All paths are repo-relative and git-tracked (checked with `git ls-files`). Line numbers are HEAD at mapping time. `services/job_worker.py` is a hot file edited by parallel phases, so the plan should cite by SYMBOL and treat the numbers below as hints.

## File Classification

| New/Modified File | Role | Data Flow | Closest Analog | Match Quality |
|-------------------|------|-----------|----------------|---------------|
| `analytics-service/services/job_worker.py` (constants, `_land_latest_switch_close`, `_defer_switch_close`, branch in `_book_switched_series`, sentinel check at its call site) | service / job handler | event-driven (queue defer) + request-response (writer then re-read) | `_check_circuit_breaker` (same file, `:1687-1797`) and `okx_archive_job._defer_job` | exact (defer), role-match (writer call) |
| `analytics-service/tests/test_okx_switched_late_close.py` (NEW) | test | event-driven (claim, dispatch, mark/defer loop) | `tests/test_derive_broker_dailies_dualmode.py::_dispatch_overrun` (drives real `dispatch`) + `tests/test_job_worker.py::TestCircuitBreakerSingleDbClock` (defer assertions) | role-match |
| `analytics-service/tests/fixtures/okx_switched_late_close_harness.py` (NEW, private copy) | test harness | transform | `tests/fixtures/okx_unit_switch_derive_harness.py` (copy the patch list, do not edit it) | exact |
| fake queue inside that harness | test double | event-driven | no Python queue simulator exists; SQL source is `supabase/schema/baseline.sql` (`defer_compute_job`, `mark_compute_job_failed`, `claim_compute_jobs_with_priority`) | no analog (restate SQL) |
| `analytics-service/tests/test_benchmark_since_census.py` (EDIT: one row) | test | static scan | itself, `EXPECTED_SINCE_SITES` | exact |
| `analytics-service/tests/test_okx_unit_switch_derive.py` (EDIT: latest-close test) | test | request-response | itself, `test_no_close_for_the_latest_completed_day_refuses_transient` (`:677`) + `_utc_now` pin from `tests/test_nav_marks_option_value.py:126` | exact |
| `TODOS.md` (ship PR: delete entry; add the refresh-failure entry) | ledger | n/a | existing entry `[261-SWITCH-ANCHOR-CLOSE-LATE]` (`:256`) | exact |
| `CHANGELOG.md`, `VERSION`, `package.json` (ship PR) | ledger | n/a | top entry `## [0.133.141.0] - 2026-12-07 ...` (`CHANGELOG.md:21`) | exact |

## Pattern Assignments

### `analytics-service/services/job_worker.py` (service, event-driven defer)

**Analog A (the defer call):** `_check_circuit_breaker`, `services/job_worker.py:1687-1797`. The new `_defer_switch_close(supabase, job)` copies its `_defer` closure + `db_execute` + `_defer_lost_ownership` shape exactly.

**Defer RPC + fence handling** (lines 1756-1797):
```python
    def _defer() -> None:
        supabase.rpc("defer_compute_job", {
            "p_job_id": job["id"],
            "p_defer_seconds": defer_seconds,
            "p_reason": f"exchange_cooldown:{exchange_name}:{remaining}s_remaining",
            # NEW-C12-06: thread the claim token so a preempted worker cannot
            # defer a job the watchdog reclaimed and another worker re-claimed.
            "p_claim_token": job.get("claim_token"),
        }).execute()

    try:
        await db_execute(_defer)
    except asyncio.CancelledError:
        raise  # never swallow cancellation — propagate to worker shutdown
    except Exception as _defer_exc:  # noqa: BLE001
        if _defer_lost_ownership(_defer_exc):
            logger.info(
                "Circuit-breaker defer preempted for job %s — another worker "
                "owns it after a watchdog reclaim; yielding without retry: %s",
                job["id"], _defer_exc,
            )
            return DispatchResult(outcome=DispatchOutcome.DEFERRED)
        raise

    logger.info(
        "Circuit breaker tripped for job %s (exchange=%s, %ds remaining)",
        job["id"], exchange_name, remaining,
    )
    return DispatchResult(outcome=DispatchOutcome.DEFERRED)
```
Deltas for Phase 270: `p_reason` is the closed literal `"switch_close_pending"` (never interpolate venue text); `p_defer_seconds` is the module constant (900, below the SQL cap of 3600); log the exception CLASS name only on lost ownership (T-256-17), not `%s` of the exception; the success INFO line must name `switch_close_pending` (it is the post-ship evidence, since `last_error` is cleared on re-claim).

**Analog B (same defer, called from deep inside a handler and returned upward):** `services/okx_archive_job.py:1093-1132` (`_defer_job`). It also clamps to the cap (`min(max(seconds, MIN_DEFER_S), MAX_DEFER_S)`); the new constant is a literal 900 so no clamp is needed, but a unit test should assert `< 3600`.
```python
    try:
        await db_execute(_defer)
    except asyncio.CancelledError:
        raise  # never swallow cancellation
    except Exception as exc:  # noqa: BLE001
        if _defer_lost_ownership(exc):
            # A watchdog reclaim gave the row to another worker: it owns the wait now.
            ...
            return DispatchResult(outcome=DispatchOutcome.DEFERRED)
        raise
```
Import note: `okx_archive_job` imports `_defer_lost_ownership` from `job_worker`; inside `job_worker.py` the helper is module-local (`:1657`), so no import is needed.

**Where the branch goes** (`_book_switched_series`, `:11401-11412`): insert immediately after `closes_by_day` is built and BEFORE the held-transfer loop (`:11418`) and `split_daily_pnl_at_switch(...)` (`:11429`). Current text:
```python
            try:
                stored_closes = await read_btc_closes()
            except BtcClosesReadError:
                return _UNIT_SWITCH_CLOSES_READ_FAILED
            if stored_closes is None:
                # The store answered and holds no usable close at all ...
                return SWITCH_ANCHOR_UNPRICED
            closes = stored_closes
            closes_by_day = {
                ts.date().isoformat(): value for ts, value in _usable_closes(closes).items()
            }
```
Copy the SAME `try / except BtcClosesReadError: return _UNIT_SWITCH_CLOSES_READ_FAILED` for the re-read (same transient token as the first read). `closes` and `closes_by_day` are plain locals of this closure, so the rebind is a simple reassignment (no `nonlocal`). `latest_close_day` is a string (`:11361`, `.isoformat()`); `date.fromisoformat(latest_close_day)` gives the `since=` value. The lazy imports at `:11321-11324` (`from services.benchmark import BtcClosesReadError, read_btc_closes`) are the pattern for the lazy `get_benchmark_returns` import, which also keeps `services.benchmark.get_benchmark_returns` patchable at call time.

**Where the sentinel is checked** (call site, `:11566-11581`). There is a direct precedent for a non-detail string checked BEFORE the generic `isinstance(_booked, str)` branch:
```python
                _booked = await _book_switched_series(_unit_switch_read, _switch_candidate)
                if _booked == "okx_transfer_coin_amount_unestablished":
                    # Phase 264 plan 05: not a unit-switch detail, a flow-read refusal of its own.
                    return await _refuse_incomplete_read(
                        "okx_transfer_coin_amount_unestablished",
                        None,
                        permanent=True,
                        read="flows",
                    )
                if isinstance(_booked, str):
                    return await _refuse_incomplete_read(
                        "daily_pnl_non_usd_okx",
                        None,
                        permanent=_booked not in _UNIT_SWITCH_TRANSIENT_TOKENS,
                        detail=_booked,
                    )
```
Add `if _booked == _SWITCH_CLOSE_PENDING: return await _defer_switch_close(ctx.supabase, job)` as the new first check. Hazard (pin by a test): a token not in `_UNIT_SWITCH_TRANSIENT_TOKENS` that reached the `isinstance` branch would classify `permanent=True`. Also `_book_switched_series`'s return annotation is `SwitchedSeries | str`, so the sentinel (a `Final[str]`) type-checks under mypy strict with no signature change.

**Constants block:** put beside `_UNIT_SWITCH_TRANSIENT_TOKENS` (`:5361-5379`), same `#:` doc-comment style, `Final[...]` annotations (mypy strict). Do NOT add the sentinel to `_UNIT_SWITCH_TRANSIENT_TOKENS` or `_UNIT_SWITCH_DETAIL_TOKENS` (`:5365`, `:5377`): a token outside `_UNIT_SWITCH_DETAIL_TOKENS` is dropped by `_refuse_incomplete_read`, which is the T-256-17 guarantee.
```python
#: ... a latest completed day whose close is not stored yet ...
_UNIT_SWITCH_TRANSIENT_TOKENS: Final[frozenset[str]] = frozenset(
    {
        _UNIT_SWITCH_HOLDINGS_READ_FAILED,
        _UNIT_SWITCH_CLOSES_READ_FAILED,
        ...
        SWITCH_ANCHOR_UNPRICED,
    }
)
```

**Writer-failure handling pattern** (never fatal, class name only): the same file's read blocks use `except _READ_PROGRAMMING_ERRORS: raise` (see `:11447-11448` for `read_key_marks`) and `_capture_read_failure`. Mirror that split: a programming error is logged at error level and captured; any other `Exception` is `logger.warning(... type(exc).__name__)` and treated as "still missing". Always `except asyncio.CancelledError: raise` first.

**Clock:** `_utc_now()` (`:675`) is the pinnable seam. Read it ONLY inside the new cutoff decision. Do not replace `_now_utc = datetime.now(timezone.utc)` (`:11065`), which is what derives `latest_close_day`; about 30 test files patch `_utc_now` and would shift under such a change.

**Writer call shape** (from `services/benchmark.py:300-306` per research): `await asyncio.wait_for(get_benchmark_returns("BTC", days=2, since=date.fromisoformat(latest_close_day), require_persist=True), timeout=<60 s constant>)`. Source failures do not raise (it returns `(None, True)`), so success is judged ONLY by re-reading `read_btc_closes()`.

---

### `analytics-service/tests/test_benchmark_since_census.py` (EDIT, static census)

**Analog:** itself, `EXPECTED_SINCE_SITES` (`:71-88`). Add exactly one row, keyed on the NEAREST ENCLOSING `def` of the new call (the key resolver at `:113-135` walks parents to the first `FunctionDef`/`AsyncFunctionDef`, so a call inside a nested helper `_land_latest_switch_close` is keyed on that name, a call in the nested closure `_book_switched_series` on that name):
```python
EXPECTED_SINCE_SITES: Counter[SiteKey] = Counter(
    {
        ...
        # Broker derive: the mark-to-market basis AND the smoothed basis each read
        # the benchmark for their own series, so two calls in one function.
        ("job_worker.py", "run_derive_broker_dailies_job"): 2,   # do NOT touch (a test asserts == 2)
        ...
        # Phase 270: the switched derive lands the latest completed day's close itself.
        ("job_worker.py", "_land_latest_switch_close"): 1,       # name = the helper that holds the call
    }
)
```
Rules the file states: the call must pass a non-`None` `since=` (a `**kwargs` splat or `since=None` counts as NOT passing and would land in `EXPECTED_NO_SINCE_SITES`, which must stay exactly the cron refresh); the roster is hand-typed, never read back from the scan. Update the docstring's "PLAN 11 ADDED ITS SITE" style note only if the plan wants a lineage line.

---

### `analytics-service/tests/fixtures/okx_switched_late_close_harness.py` (NEW, test harness, transform)

**Analog:** `tests/fixtures/okx_unit_switch_derive_harness.py` (483 lines, shared by 9+ files: READ and IMPORT from it, never edit). Import the reusable builders instead of copying them:
```python
from tests.fixtures.okx_unit_switch_derive_harness import (
    Calendar, FakeOkx, SwitchedDeriveCapture, _build_ctx,
    founder_balance_details, founder_bills, founder_closes, founder_holdings_rows,
)
```
What must be COPIED (it lives inside `run_switched_derive`, `:349-483`, and cannot be parameterised from outside): the `patches` list at `:445-470` and the `job` dict at `:471-472`. Copy it into a private `run_claim(...)` and change only three things.

1. The closes patch becomes a callable over a MUTABLE store (the shared one returns a static value, `:418-422, :464`):
```python
    async def _read_btc_closes() -> pd.Series | None:
        capture.closes_reads += 1
        if isinstance(stored_closes, BaseException):
            raise BtcClosesReadError(str(stored_closes))
        return stored_closes
    ...
        patch("services.benchmark.read_btc_closes", new=AsyncMock(side_effect=_read_btc_closes)),
```
2. Add `patch("services.benchmark.get_benchmark_returns", new=AsyncMock(side_effect=<stub>))` (the closure imports lazily, so patching the `services.benchmark` attribute works exactly like `read_btc_closes`), where the stub lands the latest close in the mutable store only while the virtual "source" is up, and returns `(None, True)` otherwise (the real writer returns normally when every source is down; do not make the stub raise except in the dedicated writer-fails arm).
3. Pin `patch("services.job_worker._utc_now", new=MagicMock(return_value=<virtual instant>))`. Pattern: `tests/test_nav_marks_option_value.py:126`, `patch("services.job_worker._utc_now", new=MagicMock(return_value=now))`. The virtual instant's DATE must equal the real UTC date, because `latest_close_day` comes from the raw `datetime.now` at `job_worker.py:11065`: build `Calendar.now()` once per test and derive every virtual instant from `cal.today` (midnight-straddle race is pre-existing in the shared harness too).

**The rpc recorder to wrap** (`_build_ctx`, `:337-345`): replace `ctx.supabase.rpc.side_effect` with a wrapper that sends `defer_compute_job` to the fake queue and everything else to the original recorder, so `read_incomplete` / compose-enqueue / `mark_compute_job_kept_figures` calls stay observable:
```python
    def _rpc(name: str, payload: dict[str, Any]) -> MagicMock:
        capture.rpc_calls.append((name, payload))
        stub = MagicMock()
        stub.execute.return_value = MagicMock(
            data=True if name == "mark_compute_job_kept_figures" else 1
        )
        return stub

    ctx.supabase.rpc.side_effect = _rpc
```
Because the derive reaches the db through `ctx.supabase` but `dispatch` itself uses module-level `get_supabase` for some paths, patch `services.job_worker.get_supabase` too if an arm reaches `_name_key_whose_derive_overran` (see Analog C below).

**Driving through real `dispatch`** (the RED arm needs the real attempt/timeout/classify wrapper): `dispatch` routes by module-global name (`handler = run_derive_broker_dailies_job`, `job_worker.py:21488+`), so it runs unchanged under the copied patch list. Precedent for calling it with patches around it: `tests/test_derive_broker_dailies_dualmode.py::_dispatch_overrun` (`:2603-2625`):
```python
        from services.job_worker import TIMEOUT_PER_KIND, dispatch
        ...
        with (
            patch.dict(TIMEOUT_PER_KIND, {"derive_broker_dailies": 0.05}),
            patch("services.job_worker.run_derive_broker_dailies_job", new=_never_finishes),
            patch("services.job_worker.get_supabase", return_value=supabase),
            patch("services.job_worker.db_execute", new=AsyncMock(side_effect=lambda fn: fn())),
            ...
        ):
            result = await dispatch(job)
```
Do not patch `run_derive_broker_dailies_job` in the new file (that is what makes the arm real); keep the harness's patches instead.

**Job dict** for key mode (the four keys are key-mode, so `dispatch` makes no status-bridge call; `strategy_id` absent): `{"id": "j-sw", "kind": "derive_broker_dailies", "api_key_id": key_id, "attempts": n, "max_attempts": 3, "claim_token": "<token>"}`. Mirror the shared harness's `job["api_key_id" if key_mode else "strategy_id"]` line (`:471-472`) and add the three queue fields.

**Fake queue (no repo analog; restate the SQL and pin it).** Constants to restate, each beside its quoted `baseline.sql` source, with a `-k queue_model_pins_baseline` source-pin test that greps those exact lines out of `supabase/schema/baseline.sql` so a change to the SQL turns the model red:

- defer, cap and decrement (`baseline.sql:4313`, `:4354-4362`):
```sql
  IF p_defer_seconds > 3600 THEN
    RAISE EXCEPTION 'defer_compute_job: p_defer_seconds % exceeds cap of 3600 (1 hour)', ...
  UPDATE compute_jobs
     SET status          = 'pending',
         attempts        = GREATEST(0, v_current_attempts - 1),
         next_attempt_at = v_next_attempt,
         claimed_at      = NULL, claimed_by = NULL, claim_token = NULL, last_error = p_reason
```
- fail and backoff (`baseline.sql:8579-8597`):
```sql
  IF p_error_kind = 'permanent' THEN v_new_status := 'failed_final';
  ELSIF v_attempts >= v_max_attempts THEN v_new_status := 'failed_final';
  ELSE v_new_status := 'failed_retry';
    CASE WHEN v_attempts <= 1 THEN ... interval '30 seconds'
         WHEN v_attempts = 2 THEN ... interval '2 minutes'
```
- claim (`baseline.sql:~2600-2601`): `attempts = attempts + 1`, fresh `claim_token = gen_random_uuid()`.

Drive loop: advance a virtual clock to the job's `next_attempt_at`, claim, `result = await dispatch(job)`, then apply DONE (`done`), FAILED (`mark_compute_job_failed` semantics, using `result.error_kind`) or DEFERRED (nothing: the defer RPC already moved the row). Use a HARD iteration cap (about 40) so a neutered cutoff goes RED by assertion rather than hanging. A lost-ownership arm makes the fake defer raise an object carrying `.code == "55006"` (see the `_CodedError` class at `tests/test_job_worker.py:5292-5295`).

---

### `analytics-service/tests/test_okx_switched_late_close.py` (NEW, test, event-driven)

**Analog (assertion style for a deferred outcome):** `tests/test_job_worker.py::TestCircuitBreakerSingleDbClock` (`:5148-5351`). Copy these three assertion shapes:

Capturing RPC calls and asserting the claim token is threaded (`:5183-5209`):
```python
        assert result is not None and result.outcome == DispatchOutcome.DEFERRED
        ...
        defer_params = next(p for n, p in rpc_calls if n == "defer_compute_job")
        assert defer_params["p_claim_token"] == "tok-W2", (
            "defer MUST thread the job's claim_token so a preempted worker "
            "cannot yank a re-claimed job (C12-06 fence)"
        )
        assert defer_params["p_defer_seconds"] == 95, ...
```
Preempted defer yields DEFERRED, not a raise (`:5257-5287`, fake rpc whose `defer_compute_job` `execute` raises an error with `.code = "55006"` and the "preempted by watchdog reclaim" message), and a genuine failure re-raises (`:5327-5351`, `pytest.raises(RuntimeError, match="connection reset")`). Mirror both for `_defer_switch_close`.

**Analog (refusal assertion for the FAILED arms):** `_assert_refused` in `tests/test_okx_unit_switch_derive.py:168-181`. The loud-ending arms (B: never arrives; the anchor-cause arm) assert the exact message
`derive_broker_dailies: realized read incomplete (daily_pnl_non_usd_okx; unit switch: switch_anchor_unpriced)` with `error_kind == "transient"` and no `csv_rows`. Import the helper pattern, or copy its three asserts, rather than re-deriving the message text.

**Arms to write** (names from RESEARCH Validation Architecture; `-k` selectors must match): `late_close` (A: close lands after the old 3-attempt budget, ends `done`; RED on pre-fix with `failed_final`), `never_arrives` (B: at or after the cutoff, no deferral, `failed_final` after exactly 3 attempts, bounded by the iteration cap), `writer_lands` (C: writer lands it on attempt 1, no `defer_compute_job` call), plus boundaries `anchor` (`total_eq="0"` stays transient FAILED and never defers), `writer_fails` (writer raises `BenchmarkCacheWriteError` or times out = missing, class name only in logs), `lost_ownership` (55006 yields DEFERRED), `no_marker` (a deferred night writes no `read_incomplete` and enqueues no compose), `transfer` (D-A: a transfer on the latest day with a late close resolves), `queue_model_pins_baseline`.

**Testing conventions in force:** `asyncio_mode = auto` (a plain `async def test_...` needs no marker, as in `test_okx_unit_switch_derive.py`; `tests/test_job_worker.py` uses explicit `@pytest.mark.asyncio`, both work); run pytest only from `analytics-service/`; never `importlib.reload`; `grep -a`. A new test file moves censuses: grep every roster that lists test files before adding it.

---

### `analytics-service/tests/test_okx_unit_switch_derive.py` (EDIT, one test, plus an optional second)

**Analog:** the test being edited, `:677-679`:
```python
    async def test_no_close_for_the_latest_completed_day_refuses_transient(self) -> None:
        cal = Calendar.now()
        run = await run_switched_derive(cal=cal, closes=founder_closes(cal).iloc[:-1])
        _assert_refused(run, "switch_anchor_unpriced", kind="transient")
```
After the fix this test would reach the real writer (a live network call from a unit test) and flip on the UTC hour. Edit the TEST only (not the shared harness): wrap the call in `patch("services.benchmark.get_benchmark_returns", new=AsyncMock(return_value=(None, True)))` and `patch("services.job_worker._utc_now", new=MagicMock(return_value=<06:30Z on cal.today>))`, keeping the assertion as the "at or after the cutoff, today's refusal unchanged" arm. Imports for `patch`/`AsyncMock`/`MagicMock` come from `unittest.mock`; the file's header (`:33-60`) does not import them yet. The sibling at `:692-693` (`closes=None`, store empty) is unaffected as long as the empty-store site stays unchanged (D-B accepted). Before touching `job_worker.py`, run every harness-using file once to know what was green (list in RESEARCH Pitfall 1).

---

### `TODOS.md`, `CHANGELOG.md`, `VERSION`, `package.json` (ship PR only)

**Analog:** the top CHANGELOG entry shape (`CHANGELOG.md:21`, `## [0.133.141.0] - 2026-12-07 — Phase 281 SEAMS: ...`; sections from this repo's vocabulary: `### Fixed`, `### Added`, `### Changed`, `### Tests`, `### Notes`, `### Root cause`). Delete (do not tick) the `[261-SWITCH-ANCHOR-CLOSE-LATE]` bullet at `TODOS.md:256` plus its sub-bullets, name that id in the CHANGELOG entry, and add the MEDIUM refresh-failure entry (CONTEXT Deferred). `VERSION` and `package.json` must be byte-equal 4-digit strings; never `npm version`. Never write the skip-trailer tokens in a commit or PR body, not even to deny them. Nothing under `.planning` on the ship branch.

## Shared Patterns

### Defer, never fail, while waiting
**Source:** `services/job_worker.py:1756-1797` (`_check_circuit_breaker`) and `services/okx_archive_job.py:1093-1132`
**Apply to:** the new `_defer_switch_close` only. Always: claim-token threaded as `p_claim_token`, `asyncio.CancelledError` re-raised, `_defer_lost_ownership` -> `DispatchResult(DEFERRED)`, any other exception re-raised so `dispatch` classifies it transient. `main_worker` takes no mark action on DEFERRED, so the defer must not be followed by a `mark_*`.

### Closed tokens, no venue text
**Source:** `services/job_worker.py:5375-5379` (`_UNIT_SWITCH_DETAIL_TOKENS` comment: "A token outside the set is never echoed")
**Apply to:** the sentinel, `p_reason`, every new log line. Exception class names only (`type(exc).__name__`), never `str(exc)` of a writer or venue error.

### Pinned clock and patched seams
**Source:** `tests/test_nav_marks_option_value.py:126` (`patch("services.job_worker._utc_now", ...)`), `tests/fixtures/okx_unit_switch_derive_harness.py:464` (`patch("services.benchmark.read_btc_closes", ...)`, patched at the `services.benchmark` attribute because the closure imports lazily)
**Apply to:** every new arm. The writer is stubbed, never real; the clock's DATE equals the real UTC date.

### Gate integrity (PROOF-01 / V-2)
**Source:** RESEARCH "PROOF-01 mechanics" (one neuter per arm; `cp` the fixed file to the scratchpad, neuter, record the first RED line verbatim, `cp` back, `cmp` silent, record GREEN). Never `git checkout`, `restore` or `stash` on uncommitted work.
**Apply to:** the four neuters in RESEARCH (disable branch, infinite cutoff, delete writer call, sentinel checked after `isinstance`).

### mypy strict and the CI commands
**Source:** `.github/workflows/ci.yml` (`mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py`, from `analytics-service/`; pytest `-n auto --dist loadgroup --cov-fail-under=80`)
**Apply to:** every analytics push. `Final[...]` module constants, no untyped helpers, no bare `Any` returns from the new helpers.

## No Analog Found

| File | Role | Data Flow | Reason |
|------|------|-----------|--------|
| the fake queue (claim / fail / defer over a virtual clock) inside `okx_switched_late_close_harness.py` | test double | event-driven | No Python queue simulator exists in the repo. `test_main_worker.py` and `test_job_worker.py` mock `mark_*`/`defer_*` as isolated calls, and `tests/test_compute_jobs_fencing.py` exercises the real SQL against a live database (the wrong lane for a pinned-clock unit arm). Restate the three SQL bodies beside quoted `baseline.sql` lines and add the source-pin test described above. |

## Metadata

**Analog search scope:** `analytics-service/services/job_worker.py`, `services/okx_archive_job.py`, `services/benchmark.py` (via RESEARCH), `tests/` (derive harness, census, job worker, dualmode, nav marks, okx archive), `supabase/schema/baseline.sql`, `CHANGELOG.md`, `TODOS.md`.
**Files scanned:** about 12 read in part or whole, plus grep over `tests/` for `DEFERRED`, `defer_compute_job`, `dispatch(` and `job_worker._utc_now`.
**Tracked-source gate:** every path named above printed from `git ls-files`; no gitignored mirror paths.
**Public repo hygiene:** repo-relative paths only; no home paths, project refs, service ids or amounts.
**Pattern extraction date:** 2026-12-07
