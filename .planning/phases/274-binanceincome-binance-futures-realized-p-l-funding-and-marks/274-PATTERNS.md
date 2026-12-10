# Phase 274: BINANCEINCOME - Pattern Map

**Mapped:** 2026-12-07
**Files analyzed:** 22 table rows (4 new files, 1 new test class inside an existing file, the rest modified; the prose-only edits are one grouped row)
**Analogs found:** 22 / 22 rows have at least a structural analog; 3 pieces inside those rows have no exact analog (see "No Analog Found")

All paths are relative to `analytics-service/` (so `routers/cron.py` is `analytics-service/routers/cron.py`) unless they are named as repo-root files (`TODOS.md`, `CHANGELOG.md`, `VERSION`, `package.json`, `src/...`, `.planning/...`). Every analog and edit target named below was checked with `git ls-files` (tracked; no gitignored runtime mirror). Line numbers are at this worktree's HEAD (`ce2244e21`). Phases 268 and 270 edit `services/job_worker.py`, and this repo's `plan-anchor-verify` job re-resolves every `file:line` a PLAN.md asserts, so cite by SYMBOL where this document gives only a symbol, and re-run a `grep -n` for any number before copying it into a plan. Numbers marked "about" are estimates: do not copy them.

## File Classification

| New/Modified File | Role | Data Flow | Closest Analog | Match Quality |
|-------------------|------|-----------|----------------|---------------|
| `services/binance_income.py` (NEW) | utility (windowed venue read) | request-response, batch | `services/exchange.py::_okx_bills_window_read` (1912-2008) + Binance fills window math (3080-3103) | role-match (no bisection analog) |
| `services/exchange.py` Binance branch of `fetch_daily_pnl` (2408-2488) | service | request-response | OKX window loop in the same function (2134-2245) + Bybit branch atomic rows / rate-limit re-raise (2750-2777) | exact (same function) |
| `services/exchange.py::fetch_mark_prices` (4454-4583) | service | request-response | itself (rename only) | exact |
| `services/funding_fetch.py::fetch_funding_binance` (370-480) | service | request-response, batch | itself + `services/exchange.py` walk-start block (3080-3103) | exact |
| `services/nav_twr.py` `BINANCE_DEPOSIT_TERMINUS_DAYS` (134) | config (constant) | n/a | `OKX_DEPOSIT_TERMINUS_DAYS` / `BYBIT_DEPOSIT_TERMINUS_DAYS` (132-133) | exact |
| `services/job_worker.py` `READ_INCOMPLETE_TOKENS`, `_DAILY_PNL_REFUSAL_ORDER` (5295, 5319) | config (closed token sets) | n/a | the `daily_pnl_truncated_bybit` entries in the same sets | exact |
| `scripts/derivegaps_probe.py::_GET_PREFIXES` (176) | config | n/a | itself | exact |
| `tests/_binance_income.py` (NEW) | test fake | request-response | `tests/_okx_bills.py::OkxBillsArchive` (227-298) + `tests/_binance_fills.py::BinanceFillsVenue` (160-277) | exact |
| `tests/test_binance_income_walk.py` (NEW) | test | request-response | `tests/test_binancefills_walk.py` (header + pinned clock, 1-90) | exact |
| `tests/test_ccxt_implicit_contract.py` (NEW) | test (AST contract gate) | transform (static scan) | `tests/test_raw_5xx_census.py` (AST census, hand-typed Counter) + `tests/test_walletoffset_probe.py::test_every_venue_method_the_probe_names_exists_on_real_ccxt` (1660) | role-match (no repo-wide implicit-name scan exists) |
| `tests/test_okx_reach_guard.py` new Binance test class | test (derive integration) | request-response | `_derive_with_real_combine` (155), `_BoundsDb` (123), `TestOtherVenuesPassNoReach` (290) in the same file | exact |
| `tests/test_exchange_harness.py` (11 sites) | test (rename + rewrite onto fake) | request-response | itself, `_make_binance_exchange` (114) | exact |
| `tests/test_exchange.py` (3894, 3935, 3987, 4076, 4134) | test (rename) | request-response | itself | exact |
| `tests/test_funding_fetch.py` (15 sites) | test (rename + rewrite onto fake) | request-response | `TestFetchFundingBinance` (71) | exact |
| `tests/test_job_worker_sync_funding.py` (619) | test (rename) | request-response | itself | exact |
| `tests/test_derivegaps_probe.py` (155, 409, 466 + new arm) | test | request-response | `_FakeBinance` (155), `_Inner` (409), `test_the_view_*` (449, 459) | exact |
| `tests/test_nav_twr.py` (`test_per_venue_terminus_constants` 1103, `test_flow_coverage_terminus_day_per_venue` 1117, parametrized test 2894) | test (pin move) | n/a | `test_per_venue_terminus_constants` | exact |
| `tests/test_derive_broker_dailies_dualmode.py` (2792) | test (closed-set pin move) | n/a | `test_the_token_set_is_exactly_the_shipped_closed_set` | exact |
| `tests/test_daily_pnl_read_verdict.py` (`_DERIVE_ONLY_FLAGS`, `_combinations`, `test_the_parity_matrix_has_the_documented_size`) | test (pin move) | n/a | the `daily_pnl_truncated_bybit` dimension in the same matrix | exact |
| `tests/test_okx_reach_guard.py::TestOtherVenuesPassNoReach` | test (premise edit) | n/a | itself | exact |
| Prose only: `routers/cron.py` (about 488), `services/funding_fetch.py` (4, 162, 377), `services/exchange.py` (4468, 4470), `tests/test_cron_router.py` (about 7535), `tests/test_walletoffset_probe.py` (about 1662) | docs-in-code | n/a | n/a | text rename, no analog needed |
| `TODOS.md`, `CHANGELOG.md`, `VERSION`, `package.json` (repo root) | ship hygiene | n/a | CLAUDE.md "CHANGELOG discipline" + "TODOS.md holds open work only" | rule-driven |

## Pattern Assignments

### `services/binance_income.py` (NEW; utility, request-response + batch)

**Allowed imports (one rule, checked):** the standard library plus `services.exchange_pagination` (that module imports only `logging`, `collections.abc`, `dataclasses`, `typing`, so it cannot loop back). The module must NOT import `services.exchange` (which imports it) or `services.funding_fetch` (which imports `services.exchange`). `services/nav_twr.py` may import the reach constant FROM this module; this module must not import `services.nav_twr`. Clock and deadline come in as parameters (see below), so the module needs no `time` import.

**Analog A (the per-window contract: deadline check before each request, scrubbed re-raise, typed outcome):** `services/exchange.py::_okx_bills_window_read`, lines 1912-2008. Copy the shape (deadline gate first, scrub on failure, caller drops an incomplete window), not the OKX cursor logic.

**Deadline gate and scrubbed re-raise** (lines 1948-1973, abridged, `...` marks elided lines):
```python
    for page in range(page_cap):
        if _monotonic() >= read_deadline:
            return kept, "deadline"
        params: dict[str, str] = {...}
        ...
        try:
            reply = await _okx_bills_fetch_with_backoff(
                exchange, method_name, params, label=label, page=page,
            )
        except Exception as e:
            # NEW-C13-04 / NEW-C13-10: re-raise so the partial series is rejected; scrub first.
            logger.error(
                "OKX bills fetch failed for %s page %d: exc_class=%s scrubbed=%s — "
                "re-raising (partial daily_pnl rejected)",
                label, page, type(e).__name__, scrub_freeform_string(str(e)),
            )
            raise
```
**What to copy:** the check `_monotonic() >= read_deadline` before EVERY request; the log line carries `type(e).__name__` plus the scrubbed message, never the raw exception (HMAC `signature=` rides in ccxt's URL). `scrub_freeform_string` lives in `services/redact.py`, which `services/exchange.py` and `services/funding_fetch.py` already import, so the walker can either take a scrubbed-logging callback from its callers or import `services.redact` (a leaf, verified: it imports only `re` and `typing`, and its docstring says it imports nothing from the service tree), so `services.redact` is also an allowed import. The closed outcome literal `Literal["complete", "cap", "deadline"]` (line 1922) is the type the caller branches on.

**Analog B (window arithmetic, one clock read, clamp):** `services/exchange.py` 3080-3103 (Binance fills), excerpt abridged, `...` marks elided lines (a `logger.warning` and a comment block):
```python
    read_now = _now_ms()
    reach_ms = read_now - BINANCE_FILLS_REACH_DAYS * 86_400_000
    if since_ms is None:
        walk_start_ms = reach_ms
    elif since_ms < reach_ms:
        _record_dq_flag("binance_fills_reach_clamped", True)
        ...
        walk_start_ms = reach_ms
    else:
        walk_start_ms = since_ms
    walk_start_ms = min(walk_start_ms, read_now)
```
plus OKX day alignment (line 2163): `_okx_window_start = _okx_start_raw - _okx_start_raw % _okx_day_ms`. The new `binance_income_walk_start_ms(read_now, since_ms)` helper is a pure function of this shape: `start = max(since_ms or reach, reach)`, align down to the UTC day, `min(start, read_now)`. CONTEXT settles `BINANCE_INCOME_REACH_DAYS = 85`; `BINANCE_FILLS_REACH_DAYS = 85` (line 811) is the precedent and its comment (806-810, "4 days under the shortest three calendar months ... exact reach rule is UNMEASURED") is the rationale to restate, not to import. `BINANCE_DEPOSIT_TERMINUS_DAYS` takes the same value, defined once.

**Where the clock lives (a trap):** tests patch `services.exchange._now_ms` / `_monotonic` (`monkeypatch.setattr(ex, "_now_ms", lambda: NOW_MS, raising=False)`, `tests/test_binancefills_walk.py:84`). `services/exchange.py` passes `read_now` and the deadline into the walker. `services/funding_fetch.py` must read them at call time (`import services.exchange as ex; ex._now_ms()`), NOT `from services.exchange import _now_ms` (that binds at import and a patch never lands).

**Typed ceiling error:** subclass `PaginationCeilingExceeded` (`services/exchange_pagination.py:43`, a `RuntimeError`) so funding can re-raise as `FundingFetchCeilingExceeded(PaginationCeilingExceeded)` (`services/funding_fetch.py:92`) and `job_worker`'s existing `except PaginationCeilingExceeded` arm (`funding_truncated`) keeps working. Static message text, no venue text (precedent: `OkxBillsWindowIncomplete`, `services/exchange.py:989-999`: "The text is static per reason, with no digit and no venue text"). Do NOT use `walk_paginated` (RESEARCH "Alternatives": cursor-only, no bisection).

**Core pattern (no repo analog; the contract is RESEARCH section 3 Pattern 1, sketch at `274-RESEARCH.md` lines 129-146):** window `[s, e]` inclusive on both ends, always send `startTime` AND `endTime`; `len(raw) < limit` (count raw rows BEFORE any Python filter) means complete; a full response bisects at `mid = (s + e) // 2` into `[s, mid]` and `[mid + 1, e]`; a full one-millisecond window raises the ceiling error; a request budget (`BINANCE_INCOME_REQUEST_CAP`, 200 like `MAX_PAGES`) raises; dedupe by (`tranId`, `incomeType`), fallback key (`incomeType`, `symbol`, `time`, `income`, `asset`, `tradeId`) never drops a row lacking `tranId`; sort the output by time; rows join the result only when the window tree completes. Windows are 7 UTC-day-aligned (`BINANCE_FILLS_WINDOW_DAYS = 7`, line 804, is the repo's own 7-day Binance window; the fills loop's `window_end = min(window_start + window_ms - 1, read_now)` is the disjoint-adjacent-window form).

---

### `services/exchange.py`, Binance branch of `fetch_daily_pnl` (lines 2408-2488; service, request-response)

**Analog:** the OKX branch of the same function for flag-on-stop behaviour, and the Bybit branch for atomic extend and rate-limit re-raise.

**Stop-flag pattern to copy for the walker's outcome** (lines 2224-2245, OKX, abridged):
```python
                if _okx_outcome != "complete":
                    ...
                    if _okx_outcome == "deadline":
                        logger.warning("OKX: read deadline (%.0fs) passed in window %s (%s) — "
                            "returning the %d bills of the earlier whole windows only", ...)
                        _record_dq_flag("daily_pnl_deadline_okx", True)
                    else:
                        logger.warning("OKX: bills page cap hit in window %s (%s) — the window is "
                            "dropped and the walk stops; daily_pnl is truncated", ...)
                        _record_dq_flag("daily_pnl_truncated_okx", True)
                    break
                all_bills.extend(_okx_window_bills)
```
For Binance: `daily_pnl_deadline_binance` (no new token: `_realized_refusal_token` maps any `daily_pnl_deadline_*` to `read_deadline`, `job_worker.py:5336`) and new `daily_pnl_truncated_binance`. Both are handled BEFORE the generic `except Exception`, and the spot fallback must NOT run for them (CONTEXT "Rate limits").

**TENSION TO RESOLVE IN THE PLAN (do not leave both readings):** RESEARCH section 5 trap 3 and the OKX excerpt above return the completed-window PREFIX on a deadline or ceiling. CONTEXT's settled block says "Income rows join `daily_pnl` only after the whole walk succeeds (no partial income mixed with spot trades)". CONTEXT wins: on a ceiling or deadline, stamp the flag, add NO income rows, and do not fall to spot. The derive refuses on the flag either way, so no derive number depends on the prefix. The plan should state this and note one consequence: a caller that does not drain DQ flags (and passes no deadline, so `read_deadline_s=None` means `float("inf")`) can still meet a ceiling and would see an empty list plus an unread flag, so the plan should decide whether the ceiling case raises instead for those callers, or accept and record that the flag is the only signal (as it already is for OKX and Bybit).

**Atomic extend** (Bybit, lines 2750-2771): build `converted_rows` locally, `daily_pnl.extend(converted_rows)` only after the loop succeeds. Today's Binance loop appends inside `for item in income` (2435); replace with a local list extended once after the whole walk.

**Rate-limit re-raise** (Bybit, lines 2772-2778):
```python
            except ccxt.RateLimitExceeded:
                # silent-failure/F-05: re-raise, but the OUTER handler swallows a Bybit
                # rate limit, so it reaches the caller only as the
                # ``daily_pnl_fetch_error_class`` flag that ``daily_pnl_read_verdict`` reads
                raise
            except Exception as exc:  # noqa: BLE001
```
Add `except (ccxt.RateLimitExceeded, ccxt.DDoSProtection): raise` ahead of the Binance generic handler (CONTEXT "Rate limits"). The spot fallback below it stays byte-for-byte.

**Existing row-conversion and scrubbed logging to keep** (lines 2415-2449 and 2467-2472): the `_finite_float(item.get("income", 0), label="Binance income")` guard, `_record_dq_flag("daily_pnl_malformed_binance", True)`, the per-row dict shape, the digit-string-to-ISO timestamp conversion, and `exc_class = type(exc).__name__; scrubbed_msg = scrub_freeform_string(str(exc))`. Do not interpolate the raw `exc`.

**Rename at the call site (2414):** `exchange.fapiPrivate_get_income(binance_params)` goes through the walker's callable, bound to `exchange.fapiprivate_get_income`.

**Guard for the TS pin:** `src/lib/freshness.trade-fetch-venues.test.ts` slices `fetch_daily_pnl`'s body to the next top-level `def` and pins the `exchange.id == "..."` literals. Put the walker in `services/binance_income.py` or a top-level helper; add no new venue literal. Run `npx vitest run src/lib/freshness.trade-fetch-venues.test.ts` from the repo root after the edit.

---

### `services/exchange.py::fetch_mark_prices` (lines 4454-4583; rename only)

**Analog:** itself. Three edits, no logic change:
- 4522: `await exchange.fapiPublic_get_premiumindex()` becomes `await exchange.fapipublic_get_premiumindex()`.
- 4552: `await exchange.private_get_v5_market_tickers({"category": "linear"})` becomes `await exchange.public_get_v5_market_tickers({"category": "linear"})`.
- Docstring 4468 and 4470 carry the same two names.

The OKX branch right above already uses the correct `public_get_public_mark_price` (4499), proof that the `public_` implicit form is the repo's own spelling. The surrounding `try/except Exception ... logger.warning` is why the wrong names were silent; leave it.

---

### `services/funding_fetch.py::fetch_funding_binance` (lines 370-480; service, request-response + batch)

**Analog:** itself (the loop to be replaced) plus the walk-start block at `services/exchange.py` 3080-3103. Keep everything outside the page loop.

**Keep:** the signature with `on_malformed` (370-376), the per-row normalisation (421-440), the dropped-row WARN (473-480) and the `_raise_if_malformed(...)` call after it. The normaliser call to preserve verbatim:
```python
            row = _normalize_funding_row(
                strategy_id=strategy_id,
                exchange="binance",
                symbol=item.get("symbol") or "",
                amount_raw=item.get("income"),
                ts_raw=item.get("time"),
                currency=item.get("asset", "USDT") or "USDT",
                raw_item=item,
            )
```
**Replace:** the `for page_idx in range(MAX_PAGES)` loop (395-471) with a call into the walker (income type `FUNDING_FEE`), same shared start helper as realized; `since_ms=None` now starts at the reach instead of omitting `startTime`. The walker's ceiling exception must surface as `FundingFetchCeilingExceeded` (`MAX_PAGES` is at 71, the class at 92). The `except Exception: logger.error(...); raise` shape at 405-414 is the error-handling pattern for a failed request; keep log-then-re-raise but log the scrubbed text (`scrub_freeform_string` is already imported at line 56) instead of raw `exc`.

**Drop the defect, do not copy it:** `current_since = last_seen_ts + 1` (451) is the order-dependent, same-ms-dropping pattern CONTEXT forbids.

**Rename:** call site 404 and prose at 4, 162, 377. Do not touch `supabase/migrations/20260416081039_funding_fees.sql` (an applied migration).

---

### `services/nav_twr.py` `BINANCE_DEPOSIT_TERMINUS_DAYS` (line 134; config)

**Analog:** lines 132-139:
```python
OKX_DEPOSIT_TERMINUS_DAYS: int = 90
BYBIT_DEPOSIT_TERMINUS_DAYS: int = 365
BINANCE_DEPOSIT_TERMINUS_DAYS: int | None = None
FLOW_TERMINUS_DAYS_BY_VENUE: dict[str, int | None] = {
    "okx": OKX_DEPOSIT_TERMINUS_DAYS,
    "bybit": BYBIT_DEPOSIT_TERMINUS_DAYS,
    "binance": BINANCE_DEPOSIT_TERMINUS_DAYS,
}
```
Change the Binance value to the reach (one definition in `services/binance_income.py`, imported here, or an equality pin test; RESEARCH section 4 prefers the constant). The comment block directly above the constants (it ends "Binance has no known deposit-history cap → None → never segments") and the `flow_retention_floor` docstring (line 1280, "or ``None`` for a no-cap venue (Binance)") must stop saying Binance is uncapped. `flow_retention_floor` itself needs no logic change: it is the single source both `job_worker` flow-fetch sites read.

**`services/job_worker.py` comments to edit with it** (comment text only, no code): the block above the first `_flow_since_ms` (about 11062 "Binance (no cap → None) fetches full history" and about 11072 "A no-cap venue (Binance) → None → since=0 (full history)"), and the comment near about 11686 ("Binance has no cap → None"). The second `_flow_since_ms` site (about 15734) has the same expression; re-grep `_flow_since_ms` before citing.

---

### `services/job_worker.py` closed token sets (`READ_INCOMPLETE_TOKENS` 5295, `_DAILY_PNL_REFUSAL_ORDER` 5319; config)

**Analog:** the `daily_pnl_truncated_bybit` entry in both. Add `"daily_pnl_truncated_binance"` adjacent to it in:
```python
READ_INCOMPLETE_TOKENS: Final[frozenset[str]] = frozenset({... "daily_pnl_truncated_bybit", "daily_pnl_binance_income_fallback", ...})
_DAILY_PNL_REFUSAL_ORDER: Final[tuple[str, ...]] = (... "daily_pnl_truncated_bybit", "daily_pnl_binance_income_fallback", "read_deadline")
```
It is permanent, so it must NOT go into `_TRANSIENT_REFUSAL_TOKENS` (5331, `{"daily_pnl_fetch_error", "read_deadline"}`). The order comment ("a cap hit is deterministic ... wins over a deadline hit") places it before `daily_pnl_binance_income_fallback`. No new token for the deadline.

**Pins that move in the same plan:**
- `tests/test_derive_broker_dailies_dualmode.py` (the `==` set equality at about 2792, add the string).
- `tests/test_daily_pnl_read_verdict.py`: `_combinations()` is an `itertools.product` over a `_FLAG_STATES` dimension per truncation flag, `_DERIVE_ONLY_FLAGS` lists the per-venue deadline and malformed flags (so `daily_pnl_deadline_binance` and `daily_pnl_malformed_binance` move its "x 5" factor), and `test_the_parity_matrix_has_the_documented_size` asserts `== 960`. A new `trunc_binance` dimension and new derive-only flags change that product and its comment; a dimension left out leaves the new flag unproven in the matrix.
- `tests/test_nav_mark_before_refusal.py` (`REFUSAL_FLAG` maps `binance` to `daily_pnl_binance_income_fallback`, still a valid refusal, so no change is required unless the plan wants the truncated flag covered there too).
- `tests/test_cron_router.py` (a list naming `daily_pnl_truncated_okx` / `_bybit`, about 7686-7700).
- `tests/test_exchange_harness.py` (the Bybit arm reads `daily_pnl_truncated_bybit`, about 748, 779, 888; copy it as the Binance arm pattern).

---

### `scripts/derivegaps_probe.py::_GET_PREFIXES` (line 176; config)

**Analog:** itself (the tuple is 176-185). Replace the two mixed prefixes only:
```python
_GET_PREFIXES: Final[tuple[str, ...]] = (
    "private_get_",
    "public_get_",
    "privateGet",
    "publicGet",
    "fapiprivate_get_",   # was fapiPrivate_get_
    "fapipublic_get_",    # was fapiPublic_get_
    "fapiPrivateGet",
    "fapiPublicGet",
)
```
The check is `name.startswith(_GET_PREFIXES)` in `ReadOnlyRecordingExchange.__getattr__` (class at 201), so a write name still fails closed. Update the comment above the tuple ("the Binance futures camel case"), which describes the old mixed form.

---

### `tests/_binance_income.py` (NEW; test fake, request-response)

**Analog 1 (call-recording async callable with begin/end/limit filtering and an `effect`):** `tests/_okx_bills.py::OkxBillsArchive` (class at 227). Copy the structure:
```python
class OkxBillsArchive:
    def __init__(self, rows, *, ignore_after=False, ..., reach_floor_ms=None) -> None:
        ...
        self.rows: list[dict[str, str]] = [dict(r) for r in rows]
        self.calls: list[dict[str, str]] = []
        self.effect: BaseException | None = None

    async def __call__(self, params: dict[str, str]) -> dict[str, Any]:
        self.calls.append(dict(params))
        if self.effect is not None:
            raise self.effect
        rows = self.rows
        if "begin" in params:
            rows = [r for r in rows if int(r["ts"]) >= int(params["begin"])]
        if "end" in params:
            rows = [r for r in rows if int(r["ts"]) <= int(params["end"])]
        ...
        limit = int(params.get("limit", "100"))
        return {"code": "0", "data": [dict(r) for r in rows[:limit]]}
```
Binance version: inclusive `startTime`/`endTime` on `int(r["time"])`, filter by `incomeType` when sent, truncate to `min(int(limit), 1000)`, an `order` switch (ascending, descending, shuffled with a seeded `random.Random`), copy-on-return (`dict(r)`), record `dict(params)` in `calls`, optional raise-on-nth-call, `time` served as int or str (switch).

**Analog 2 (module docstring convention and venue-rule switches):** `tests/_binance_fills.py` module docstring (1-56) and `BinanceFillsVenue` (160-277). Copy:
- the header split "DOCUMENTED venue rules" (limit default 100 max 1000, inclusive start and end, 7-day default when neither is sent, three-month retention, `tranId` unique per `incomeType`) vs "UNMEASURED (the docs are silent ...)" (result order, behaviour of a startTime older than three months), each unmeasured rule a switch;
- the pinned clock constants (`NOW_MS = 1795176000000  # 2026-11-20T12:00:00Z` at 73, `DAY_MS` 75, `WEEK_MS` 76): import them (`from tests._binance_fills import NOW_MS`) rather than redefining, so every Binance fixture shares one instant;
- the out-of-reach switches `reach_days` + `out_of_reach: "raise" | "empty"` with `raise ccxt.BadRequest(...)` (inside `BinanceFillsVenue._serve`), so a clamp regression is observable in both states.
- Note the fills fake sorts oldest-first by default; the income fake's default must NOT be a single ordering, since Binance documents none (RESEARCH section 7).

**Fixture rule:** fixture dates relative to the patched clock and inside the 85-day reach; never literal 2023-2024 dates (they fall outside the now-relative walk).

**One fake for all consumers:** `fetch_daily_pnl`, `fetch_funding_binance`, the sync-funding tests and derivegaps `_FakeBinance`. Expose an object whose `__call__` can be assigned to `exchange.fapiprivate_get_income = fake`; that attribute assignment is exactly what the contract scan will see and validate.

---

### `tests/test_binance_income_walk.py` (NEW; test, request-response)

**Analog:** `tests/test_binancefills_walk.py` lines 1-90. Copy:
- the module docstring structure: WHY paragraph, "Every test drives the REAL ..." sentence, an INSTANTS table with each instant hand-typed beside its ISO form, and a **PROOF-01 NEUTER** list naming, per arm, the exact neuter and the arm that goes RED (map onto RESEARCH N4-N9);
- the autouse pinned clock (lines 81-84):
```python
@pytest.fixture(autouse=True)
def _pinned_clock(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(ex, "_now_ms", lambda: NOW_MS, raising=False)
```
- `import services.exchange as ex`, `from tests._binance_fills import NOW_MS`, `import pytest`, `import pytest_asyncio` for fixtures with teardown.
- Expected request sequences read from the fake's `calls` log, never derived from the code under test.

**Required arms (CONTEXT + RESEARCH Validation Architecture):** window carries `startTime` and `endTime`; start clamped to the reach and day-aligned; a caller `since_ms` older than the reach is clamped, a newer one kept; ascending, descending and shuffled yield identical rows; a same-millisecond group larger than `limit` raises the named ceiling error (never a short read); a same-ms group that fits is never split; dedupe by (`tranId`, `incomeType`) for realized AND funding; atomic rows on a mid-walk failure (no partial income plus spot); `ccxt.RateLimitExceeded` is not swallowed into the spot fallback; deadline flag and truncation flag stamped with no income rows and no spot call; funding start equals realized start at one patched clock; logged text carries no `signature=`.

Run with `--no-cov -p no:cacheprovider` per the research quick command; the CI pytest string is pinned byte-identical, never edit it.

---

### `tests/test_ccxt_implicit_contract.py` (NEW; test, transform / static scan)

**Analog 1 (the class-attribute `hasattr` check to generalize):** `tests/test_walletoffset_probe.py::test_every_venue_method_the_probe_names_exists_on_real_ccxt` (line 1660), abridged:
```python
    import ccxt.async_support as cx

    named = set(re.findall(r"\.(fapiPrivate\w+|private_get_\w+)\(", _PROBE_SRC))
    assert any(n.startswith("fapi") for n in named)  # the scan sees the Binance read
    for venue, name in (...):
        assert hasattr(getattr(cx, venue), name), (venue, name)
```
Keep it (CONTEXT: it stays). Its regex `fapiPrivate\w+` matches that script's real name `fapiPrivateGetIncome`, so no edit is needed; only its docstring prose (about 1662) names the wrong spelling. Keep its two structural ideas: a "scan sees the Binance read" guard-the-guard assertion, and class attributes only (no instance, no network).

**Analog 2 (AST census discipline, hand-typed exemption Counter, predicate stated in the docstring):** `tests/test_raw_5xx_census.py`:
- docstring sections WHAT THIS PINS / WHY A GUARD AND NOT A GREP / THE SCANNER'S PREDICATE, STATED IN FULL / WHAT THIS CENSUS CANNOT SEE;
- the count-pinned allowlist style (symbols `CensusKey` 131, `QUARANTINE` 137, `EXPECTED_SITE_COUNT` 154, `EXPECTED_TRIPLE_COUNT` 155, `NON_500_REASONS` 172):
```python
CensusKey = tuple[str, str, int]
QUARANTINE: Counter[CensusKey] = Counter({("cron.py", "cron_sync", 500): 2, ...})
EXPECTED_SITE_COUNT = 12
EXPECTED_TRIPLE_COUNT = 9
```
  Map to: `ALLOWLIST: Counter[tuple[str, str]]` keyed `(file basename, name)` with a pinned count each, a dated reason per entry (the `NON_500_REASONS: dict[CensusKey, str]` pattern), `==` comparison rather than containment so a stale exemption cannot linger, a hand-typed `EXPECTED_SITE_COUNT`, and a test asserting the Counter is multiplicity-preserving. Key on (file, name), never a line number (its docstring measured 5 of 19 line citations wrong).
- Every expected number is a LITERAL, never read from the subject.
- Scanner uses `ast.walk`. Unlike the 5xx census it must NOT skip `tests/`.

**Design to implement (RESEARCH section 8, settled in CONTEXT):**
1. Roots from `cls().describe()["api"]` top-level keys across `services.exchange.EXCHANGE_CLASSES` (binance, okx, bybit, deribit), lower-cased, plus `public`/`private`. Shape: root, optional `_`, verb (`get|post|put|delete|patch`), then `_` or a capital or digit; case-insensitive on root and verb.
2. Collect `Attribute.attr`, `def`/`async def` names, `keyword.arg`, and string constants that `fullmatch [A-Za-z0-9_]+` (so `getattr(exchange, "...")` and tuples like `_okx_method = "private_get_account_bills"` are caught; the `def` names in `tests/test_derivegaps_probe.py` (`_FakeBinance` at 155, `_Inner` at 409) are invisible to an Attribute-only scan).
3. Binding: a lower-cased name starting `fapi|dapi|sapi|eapi|papi` must exist on `ccxt.async_support.binance`; any other name on at least one `EXCHANGE_CLASSES` class; `hasattr(cls, name)` on the class.
4. Filters, not calls: a string ending `_` or that is a proper prefix of an existing name (`scripts/derivegaps_probe.py::_GET_PREFIXES`, `services/okx_bills_chain.py` line 43, `scripts/navbreach_anchor_probe.py` line 137, `tests/test_walletoffset_probe.py` about 1674, `tests/test_okx_bills_chain.py` about 211). Deliberate negatives by (file, name) with counts: `private_post_account_bills` (`tests/test_derivegaps_probe.py` about 420, 447), `private_post_buy` and `private_get_get_no_such_endpoint` (`tests/test_navbreach_anchor_probe.py` about 522, 563, 565). A negative arm proves an unlisted occurrence fails. Re-grep each before pinning.
5. Version pin: `^ccxt==([0-9.]+)$` from `requirements.txt` equals `ccxt.__version__` (4.5.89 today).
6. Self-tests run the scanner on in-memory source strings: planted `exchange.fapiPrivate_get_income(...)`, planted `def fapiPublic_get_premiumindex`, planted string `"private_get_v5_market_tickers"`; each yields a finding naming file, line, name; the real names yield none; a planted fake path under `tests/` is scanned. Guard-the-guard: a non-trivial minimum total and the known real names found (`fapiprivate_get_income` after the rename, `private_get_v5_position_closed_pnl`).
7. Failure message `file:line name (kind)`.

**Coexistence to preserve:** `tests/test_cron_router.py::_ExplodingExchange.__getattr__` (about 4540-4600) answers any name; the scan sees only a docstring there, so nothing to exempt. `tests/test_derivegaps_probe.py`'s read-only view resolves by prefix, while the contract test checks NAMES; both need the lower-case fapi names.

---

### `tests/test_okx_reach_guard.py` new Binance test class (test, derive integration)

**Analog:** same file. Reuse, do not copy:
- `_BoundsDb(StrategyDb)` (123), `_RecordingCsvDelete` (131), `_RecordingCsvQuery` (139): record delete bounds.
- `_derive_with_real_combine(db, *, venue, realized, funding, now, equity=..., stored_marks=False)` (155, ends about 225): a private patch list that keeps the REAL `combine_realized_and_funding` running and drives `run_derive_broker_dailies_job`. The patch to change for this phase:
```python
        patch("services.ccxt_flow_fetch.fetch_ccxt_transfers", new=AsyncMock(return_value=[])),
        patch("services.job_worker._utc_now", new=MagicMock(return_value=now)),
```
  The flow-bound gate must capture the `since` argument of `fetch_ccxt_transfers` (`job_worker` passes `(ctx.exchange, "deposits"|"withdrawals", _flow_since_ms, now_ms)` at about 11186-11194). Adding an optional keyword to `_derive_with_real_combine` whose default keeps today's patch is the surgical choice.
- Oracle rule (module docstring): dates typed from today minus a LITERAL (here 85 for the reach; never read `BINANCE_INCOME_REACH_DAYS` back), every in-reach day at least 5 days inside, comparisons `>=`, because a UTC midnight can only move the derive's reach one day later.
- `TestOtherVenuesPassNoReach` (290) parametrizes `["bybit", "binance"]` and asserts `_upserted_days(db)[0] == _day(today, 113)` with the comment "These venues' realized reads reach 365 days or inception", false for Binance after this phase. Split Binance out of that parametrize into the new class.

**New Binance class contents (RESEARCH section 4):** a Binance deposit older than the reach writes no `csv_daily_returns` row before the reach (the reproduction was 120 invented zero-return days from a 200-day-old deposit); `fetch_ccxt_transfers` is called with `since` equal to the floor, not 0; a stored row older than the reach survives (reuse `_STORED = 0.0123` at 233 and the `db.csv[(STRATEGY, day)]` pattern in `TestNonSwitchedDeriveKeepsPreReachRows`, 254); the Binance derive still passes `realized_reach_start=None`. Add rows to the module docstring's PROOF-01 table (id, guard, neuter, class that goes RED), e.g. RESEARCH N10.

---

### Test rename/rewrite sites (modified tests)

- **`tests/test_exchange_harness.py`** (lines 118, 347, 370, 386, 404, 415, 433, 450, 954, 1121, 1134). `_make_binance_exchange` (114) builds `MagicMock(spec=ccxt.binance)` and sets `exchange.fapiPrivate_get_income = AsyncMock(return_value=[])`. A `spec=` mock lets a test SET any name (it only restricts reads), which is why the wrong name passed every test. Rewrite onto the shared fake; `test_since_ms_passed_as_starttime` (about 395-406) asserts `startTime == since_ms` for 2024-01-01 and cannot survive the clamp: re-aim it at a `since_ms` inside the reach and add a clamp arm. A plain rename is not enough: every fixture dated 2024 (e.g. `_ts(2024, 3, 10, 14)`) now falls outside the now-relative walk.
- **`tests/test_funding_fetch.py`** (15 sites; `TestFetchFundingBinance` at 71). Pattern: `mock_exchange = AsyncMock(); mock_exchange.id = "binance"; mock_exchange.fapiPrivate_get_income = AsyncMock(return_value=[...])` and `mock_exchange.fapiPrivate_get_income.await_args`. `test_pagination_advances_startTime` (about 145-171) feeds a page of 1000 identical rows with one `tranId`, which dedupe collapses to one row; rewrite it onto the window-honouring fake with distinct `tranId`s.
- **`tests/test_exchange.py`** 3894 (`fapiPublic_get_premiumindex` mock in the `fetch_mark_prices` Binance test, with `caplog` assertions on the per-symbol WARNING), 3935 (Bybit `private_get_v5_market_tickers`), 3987, 4076, 4134 (income). The marks tests are pure renames (the mock is `MagicMock()` with `.id`; response shapes are already right); keep the `caplog` assertions.
- **`tests/test_job_worker_sync_funding.py:619`** `ex.fapiPrivate_get_income = AsyncMock(...)`: rename; add an arm for a checkpoint older than the reach.
- **`tests/test_derivegaps_probe.py`** `_FakeBinance` (155, `async def fapiPrivate_get_income(self, params)` returning one row with `"time": str(_NEWEST_MS)`), `_Inner` (409), the call through the view (about 466) and `test_the_view_forwards_plain_attributes_and_counts_each_get_call` (459). These are `def` names, so only the AST scan catches them. Add the arm RESEARCH section 6 asks for: the view resolves both real names and still refuses `private_post_account_bills` (pattern: `test_the_view_resolves_no_write_method` at 449, `with pytest.raises(AttributeError): getattr(view, name)` then `assert inner.hits == []`).
- **`tests/test_nav_twr.py`**: `test_per_venue_terminus_constants` (1103) hard-codes `BINANCE_DEPOSIT_TERMINUS_DAYS is None` and `"binance": None`; `test_flow_coverage_terminus_day_per_venue` (1117); the parametrized `test_ccxt_history_reaches_inception_follows_the_retention_floor` (2894). Tests that pass `retention_floor=None` explicitly (about 1216 and 1267) need no change.
- Never edit the name census into `supabase/migrations/20260416081039_funding_fees.sql` or `CHANGELOG.md` history.

---

## Shared Patterns

### Scrub before logging a venue exception
**Source:** `services/exchange.py` 2467-2472; `services/funding_fetch.py` imports `scrub_freeform_string` (line 56).
**Apply to:** the new walker, the Binance branch of `fetch_daily_pnl`, `fetch_funding_binance`.
```python
exc_class = type(exc).__name__
scrubbed_msg = scrub_freeform_string(str(exc))
logger.warning("... exc_class=%s, scrubbed=%s", exc_class, scrubbed_msg)
```
Binance signed URLs end `&signature=<HMAC>`. Never interpolate the raw exception, and never `exc_info=True`.

### Closed refusal tokens only
**Source:** `services/job_worker.py::READ_INCOMPLETE_TOKENS`. **Apply to:** every flag the Binance read can stamp. A token outside the set is never written; venue text must not reach a persisted row.

### Clock and deadline seams
**Source:** `services/exchange.py` 313 (`_monotonic`) and 322 (`_now_ms`). **Apply to:** all new read code; tests patch the module attributes. Read the clock once per read and pass `read_now` down (as `read_now = _now_ms()` at line 3082), so no window straddles a UTC midnight.

### Typed errors, static text
**Source:** `OkxBillsWindowIncomplete` (`services/exchange.py:989`), `PaginationCeilingExceeded` (`services/exchange_pagination.py:43`), `FundingFetchCeilingExceeded` (`services/funding_fetch.py:92`). **Apply to:** the walker's ceiling error; the message carries no venue text and no row data.

### Fake style for venue tests
**Source:** `tests/_okx_bills.py` and `tests/_binance_fills.py`. **Apply to:** `tests/_binance_income.py` and all rewritten Binance income tests. Helper modules have no `test_` functions (never collected), carry a long docstring splitting DOCUMENTED from UNMEASURED venue rules, and add behaviour as additive default-off switches.

### PROOF-01 neuter procedure
**Source:** RESEARCH "PROOF-01 neuter recipes"; precedent in the `tests/test_okx_reach_guard.py` module docstring table and `tests/test_binancefills_walk.py`. **Apply to:** every new gate (contract test, walk, funding, marks, flow-bound). Backup with `cp` to the scratchpad, neuter, RED naming the arm, restore with `cp` and `cmp`, GREEN; record all four lines verbatim in the plan SUMMARY. Never `git checkout`, `git restore` or `git stash` on uncommitted work.

### Ship hygiene (repo CLAUDE.md, not code)
**Apply to:** the final ship plan. Delete the `TODOS.md` entry `[187-BINANCEINCOME-NEXT-MILESTONE]` (at line 1060 today; locate by id) in the same PR and name it in the CHANGELOG entry; add the composite-floor follow-up entry (CONTEXT "Composite floor"); write a CHANGELOG entry in the repo's section vocabulary (`### Fixed`, `### Added`, `### Changed`, `### Tests`, `### Notes`); `VERSION` and `package.json` byte-equal 4-digit strings; no change under `.planning/` on the ship branch; no AI-authorship trailers (user memory overrides the harness reminder); never write the CI-suppress tokens, even to deny them; `mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py` clean before every push; rebase before each push (Phases 268 and 270 edit `services/job_worker.py`).

## No Analog Found

| File / piece | Role | Data Flow | Reason |
|--------------|------|-----------|--------|
| Bisecting window walk inside `services/binance_income.py` | utility | request-response | Every existing walker advances by cursor (`walk_paginated`, `_okx_bills_window_read`) or by `since` (`fetch_my_trades`, the old `fetch_funding_binance`). None splits a full window by time. Use RESEARCH section 3 Pattern 1 and take only the deadline/scrub behaviour from `_okx_bills_window_read`. |
| Repo-wide ccxt implicit-name AST scan | test | transform | Only a per-script regex check exists (`test_walletoffset_probe.py:1660`). Structure comes from `tests/test_raw_5xx_census.py`; predicate and binding rules are RESEARCH section 8. |
| Flow-bound derive gate capturing `since` | test | request-response | `_derive_with_real_combine` patches `fetch_ccxt_transfers` to return `[]` and records no arguments; a recording variant is new. |

## Metadata

**Analog search scope:** `analytics-service/services/{exchange,funding_fetch,nav_twr,job_worker,exchange_pagination}.py`, `analytics-service/scripts/derivegaps_probe.py`, `analytics-service/tests/{_okx_bills,_binance_fills,test_okx_reach_guard,test_binancefills_walk,test_raw_5xx_census,test_walletoffset_probe,test_exchange_harness,test_exchange,test_funding_fetch,test_derivegaps_probe,test_nav_twr,test_derive_broker_dailies_dualmode,test_daily_pnl_read_verdict,test_nav_mark_before_refusal}.py`
**Files scanned:** about 24, targeted reads only (`services/exchange.py` and `services/job_worker.py` read by section after grep)
**Tracked-source gate (#3645):** 31 of the named source and test files verified with `git ls-files` across two batches (the 20 first listed plus `tests/test_binancefills_walk.py`, `tests/test_nav_mark_before_refusal.py`, `tests/test_daily_pnl_read_verdict.py`, `services/okx_bills_chain.py`, `scripts/navbreach_anchor_probe.py`, `tests/test_okx_bills_chain.py`, `tests/test_navbreach_anchor_probe.py`, `tests/test_cron_router.py`, `routers/cron.py`, `services/ccxt_flow_fetch.py`, `requirements.txt`); none is a mirror.
**Pattern extraction date:** 2026-12-07
