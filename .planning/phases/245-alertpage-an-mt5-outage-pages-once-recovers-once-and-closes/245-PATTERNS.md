# Phase 245: ALERTPAGE - Pattern Map

**Mapped:** 2026-11-28
**Files analyzed:** 12 (7 modified source, 4 modified tests, 1 new test)
**Analogs found:** 12 / 12 (all analogs are tracked files under `analytics-service/`; cite by symbol, line numbers are HEAD hints)

All paths are relative to `analytics-service/`.

## File Classification

| File | Role | Data Flow | Closest Analog | Match |
|------|------|-----------|----------------|-------|
| `services/mt5_outage_alert.py` (new `note_relaunch_debt_state`, in-flight set) | service (tracker) | event-driven | `note_relaunch_debt_settled` same file | exact |
| `services/mt5_relogin.py` (one call after `debt_owed_at_start`; `_stash_for_outage_alert`, `_page_for_outage_alert` to ERROR) | service | request-response | its own `_page_for_outage_alert` | exact |
| `services/ops_alert.py` (`page` credit map, constant, reset) | service | pub-sub | `page` + `_reset_ops_alert_for_tests` same file | exact |
| `services/ops_alert_open.py` (`record_open_page`, `close_open_page` to ERROR) | service | CRUD | own handlers | exact |
| `services/mt5_validation_liveness.py` (`PROBE_TICK_BOUND_S`, probe handlers) | service | request-response | own `PROBE_TICK_BOUND_S` | exact |
| `services/mt5_session_monitor.py` (probe-bound arm feeds `tick_deadline`) | service | event-driven | heal branch `record_mt5_session_reading(KIND_TICK_DEADLINE, ...)` same function | exact |
| `sentry_init.py` (no-DSN ERROR) | config | startup | none for logging; `_resolve_environment` | partial |
| `tests/test_mt5_outage_alert.py`, `test_mt5_relaunch_debt_alert.py`, `test_ops_alert.py`, `test_mt5_validation_liveness.py`, `test_sentry_init.py` | test | fake-clock | same files | exact |
| NEW `tests/test_alert_path_handler_levels.py` (ALRT-04 AST pin; name is planner's choice) | test | AST over source | `_loop_survival_defects` + `_HEAL_GUARD_MUTANTS` | role-match |

## Pattern Assignments

### `services/mt5_outage_alert.py` new `note_relaunch_debt_state` (tracker, event-driven)

**Analog:** `note_relaunch_debt_settled` (approx lines 655-705). Copy the never-raises shape: one `try`, handler body is one nested `try` with an argument-free `except BaseException` fallback and no `await` inside it.

```python
    except Exception as exc:  # noqa: BLE001 - an alert must never replace the heal
        try:
            logger.warning(   # <- new/moved code uses logger.error (ALRT-04)
                "mt5 outage alert: the relaunch-debt recovered notice failed - "
                "the heal is unaffected (exc_class=%s)",
                type(exc).__name__,
            )
        except BaseException:  # noqa: BLE001 - IN-06 shape, no await inside
            logger.warning("... and the failure could not be described")
```

Core: read `_DEBT.debt_paged` under `_LOCK`, call `note_relaunch_debt_settled()` only if `debt_paged and not debt_owed` (RESEARCH sketch, Pitfall 2: never an unconditional per-tick call, its `not paged` branch does a durable read). `note_relaunch_debt_settled` already clears `since/busy_ticks/debt_paged/recorded` before paging, so the next episode starts clean.

**In-flight set (F1):** analog is `_send_recovered` (line ~443-477): `_RECOVERY_TASKS.add(task)` + `task.add_done_callback(_RECOVERY_TASKS.discard)`. Add the source to the new set synchronously right after `page` returns, before `create_task` or the inline `await _finish_recovered`. Discard in `_finish_recovered`'s `finally` AND via `add_done_callback` (cancelled-before-first-run leak, Pitfall 1). Existing `finally: if not scheduled: _DURABLE_CHECKED.discard(source)` under `_LOCK` is the lock idiom. Also clear the new set in `_reset_outage_state_for_tests`.

### `services/mt5_relogin.py` (service)

Insertion point: immediately after `debt_owed_at_start = mt5_relaunch_debt(terminal_key)` (~line 2886): `await _page_for_outage_alert(note_relaunch_debt_state, debt_owed=...)`. Note `_page_for_outage_alert(notify, **kwargs: str)` types kwargs as `str`; widen the annotation for a bool or pass a different shape (mypy strict). Keep existing settle call (~line 3090: `if debt_owed_at_start and not mt5_relaunch_debt(terminal_key): await _page_for_outage_alert(note_relaunch_debt_settled)`).

Wrapper to level-change (~1256-1266):

```python
    try:
        await notify(**kwargs)
    except Exception as exc:  # noqa: BLE001 - the heal must never see this
        try:
            logger.warning(  # -> logger.error
                "mt5 session heal: the relaunch-debt alert failed - the heal is "
                "unaffected (exc_class=%s)", type(exc).__name__)
        except BaseException:  # noqa: BLE001 - IN-06 shape, no await inside
            pass
```

Its fallback arm logs nothing; ALRT-04 pin must decide whether a silent `pass` fallback is allowed (it is the IN-06 argument-free arm; allowlist it explicitly rather than weaken the pin).

### `services/ops_alert.py` (service, pub-sub)

Analog: `page` Sentry block (`sentry_ok = event_id is not None`, `scope.fingerprint = ["ops_alert", source_n, cause_n, event_n]`). Add module constant + `dict[tuple[str,str,str], float]` credit map using the `now = time.monotonic()` `page` already computes; clear in `_reset_ops_alert_for_tests`. RESEARCH "Credit decision" sketch is the target. Do NOT touch `_admit_through_window` / `_release_window` (Phase 246). Keep the substring `no channel delivered the page` in `_settle_window`'s ERROR (three tests match it).

### `services/ops_alert_open.py` (CRUD, N2)

`record_open_page` handler (~line 262-272): arg arm and `except BaseException` fallback both `logger.warning` -> `logger.error`. Same shape in `close_open_page` ("UPDATE matched no open row" + except). Keep retry flags untouched.

### `services/mt5_session_monitor.py` (WR05)

Analog: the heal branch in the same `run_mt5_session_monitor_tick` that feeds `record_mt5_session_reading(KIND_TICK_DEADLINE, ...)`; `KIND_TICK_DEADLINE` already imported (`services/mt5_session_episodes.py:161`). In the probe-bound `except asyncio.TimeoutError:` arm: ERROR, then `await note_outage_reading(ROLE_VALIDATION, state, kind, code, poll_interval_s=interval)` using `classify_reading(KIND_TICK_DEADLINE, None)`. Cause string must match `OPS_ALERT_CAUSE_RE` (`tick_deadline` does). Leave the reader-bound arm (246).

### `services/mt5_validation_liveness.py` (ALRT-03)

`PROBE_TICK_BOUND_S` currently `_MT5_RELOGIN_LEASE_WAIT_DEFAULT_S + _PROBE_THREAD_BOUND_S + ops_alert_open._OPEN_PAGE_TIMEOUT_S` (~lines 130-134). New: add `mt5_xlease._MT5_XLEASE_RPC_TIMEOUT_S` and `2 * _OPEN_PAGE_TIMEOUT_S`; correct the stale comment and the module docstring CADENCE paragraph. Probe handlers (`except Exception` WARNING -> ERROR; add ERROR to the `Mt5TerminalLeaseUnavailableError` arm for parity with `mt5_relogin`).

### `sentry_init.py` (config)

No logger exists; add `import logging` and a module logger. In `init_sentry`'s no-DSN branch (`dsn = os.getenv("SENTRY_DSN")`, `if not dsn: return`): `if _resolve_environment() == "production": logger.error(...)`. Test shape (`tests/test_sentry_init.py`): `monkeypatch.delenv("SENTRY_DSN")`, `setenv("RAILWAY_ENVIRONMENT_NAME", "production")`, `caplog` ERROR; plus negative.

## Test Patterns

### Fake clocks (reuse, do not invent)
- `tests/test_ops_alert.py` `FakeClock` (`monotonic`, `advance`), installed as `monkeypatch.setattr(ops_alert, "time", clock)` in the `chan` fixture; Sentry via `monkeypatch.setattr(ops_alert, "sentry_sdk", spy)` (`spy.capture_message.return_value = None` for no id); email via `FakeHttp` (`status = 502`).
- `tests/test_mt5_outage_alert.py`: `_Clock` for `mt5_outage_alert._utcnow` (`clock` fixture); `_unsettled_page(monkeypatch)` (~line 991) returns a never-settling future to drive F1; `_drain_recovery_tasks_for_tests`; `_FakeCronRuns` + `_REAL_OPEN_PAGE_FUNCTIONS` for per-episode open/close row counts; conftest autouse `ops_alert_open_store` counters (`read_calls`, `close_calls`, `record_calls`).
- Trap: `real_channel` fixture does NOT patch `ops_alert.time`; any relapse-credit test must patch `ops_alert.time` and advance it.
- Heal ticks with a debt: `_busy_lease`, `_owe_relaunch_debt`, `_install_client`, `_set_full_env` (`tests/test_mt5_relaunch_debt_alert.py`, `tests/test_mt5_relogin.py`); use `_install_client(monkeypatch, {"initialize": True})` for ticks after the manual clear (the wedged scenario is ~10 s per tick).
- Monitor tick tests: `tests/test_mt5_validation_liveness.py` autouse `_jobs_heal_is_a_noop`.

### Never-raises pin for the new tracker entry
`tests/test_mt5_outage_alert.py` ~lines 1301-1317: add `mt5_outage_alert.note_relaunch_debt_state` to `_TRACKER_ENTRY_POINTS`:

```python
_TRACKER_ENTRY_POINTS = (
    mt5_outage_alert.note_outage_reading,
    mt5_outage_alert.note_wedge_evidence,
    mt5_outage_alert.note_recycle_file_versions,
)

@pytest.mark.parametrize("symbol", _TRACKER_ENTRY_POINTS, ids=lambda s: s.__name__)
def test_each_tracker_entry_point_satisfies_the_shared_never_raises_predicate(symbol):
    from tests.test_mt5_relogin import _heal_guard_defects
    source = textwrap.dedent(inspect.getsource(symbol))
    assert _heal_guard_defects(source, required_names=()) == [], symbol.__name__
```

Import `_heal_guard_defects` / `_HEAL_GUARD_MUTANTS` from `tests/test_mt5_relogin.py` (def ~line 5285); never copy (`tests/test_mt5_session_monitor.py:51-57` is the import precedent).

### Budget pin that can fail
Existing (`tests/test_mt5_validation_liveness.py:870-888`, `test_the_tick_bounds_cover_the_recovery_work_they_wrap`) asserts `PROBE_TICK_BOUND_S >= lease_wait + thread_bound + open_s`, a `>=` lower bound, so widening keeps it green. Add a new test (do not edit shared test, 246 also edits this file) that drives a credited post-restart recovery and counts `read_calls + close_calls` from `ops_alert_open_store`, then asserts the bound >= lease + thread + `_MT5_XLEASE_RPC_TIMEOUT_S` + calls * `_OPEN_PAGE_TIMEOUT_S`.

### ALRT-04 AST pin (new file)
Analog for walking `ExceptHandler` nodes over source text with a mutant calibration table: `tests/test_mt5_session_monitor.py` `_handler_type` (line ~1489) and `_loop_survival_defects(source) -> list[str]` (~1493), parameterised by source text so a mutant can be fed ("a structural gate only ever run against the file it polices is indistinguishable from one that returns the empty list"). Shape: function over `ast.parse(source)` returning named defects (handler in symbol X logs at `warning`); feed a mutant containing a `logger.warning` arm and assert it is named; run on the five files + `mt5_session_monitor.py` with a by-symbol allowlist (246 scrub-reader arms, `await_delivery` silent return, floor `logger.log(ERROR if outage else WARNING)`, argument-free IN-06 `BaseException` fallbacks that cannot log, `mt5_relogin` heal outer catch-all and recycle-path warnings per RESEARCH Q4 rows 13/14/19/20).

## Shared Patterns

### Never-raises alert path (apply to every touched handler)
One `except Exception` whose body is one nested `try` with argument-free `except BaseException`; no `await` inside the handler; never `except BaseException` around an await. Level change inside is safe (RESEARCH).

### Lock-guarded process-local state
`with _LOCK:` around reads/writes of `_DEBT`, `_RUNS`, `_DURABLE_CHECKED`; test resets live in `_reset_outage_state_for_tests` / `_reset_ops_alert_for_tests`; add every new module-level dict/set to its reset.

### PROOF-01
Neuter, see RED with the named arm (e.g. "paged 2 times, expected 1"), restore via `cp` from a byte backup, `cmp`, GREEN; record verbatim in each plan SUMMARY. mypy strict and the analytics pre-push check in every analytics plan. Write scopes listed by symbol (246 shares `ops_alert.py` and `mt5_validation_liveness.py`); add new test functions rather than editing shared ones.

## No Analog Found

| File | Role | Reason |
|------|------|--------|
| `sentry_init.py` startup ERROR | config | No module logger or production predicate exists; use RESEARCH Q4 shape. |

## Metadata

**Analog search scope:** `analytics-service/services`, `analytics-service/tests`
**Tracked check:** `git ls-files` confirmed `services/mt5_outage_alert.py` and `tests/test_mt5_outage_alert.py` tracked; all analogs are in-tree source, none are runtime mirrors.
**Pattern extraction date:** 2026-11-28
