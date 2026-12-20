# Phase 290: FXRATES - Pattern Map

**Mapped:** 2026-12-20
**Files analyzed:** 8 new + 17 modified (touch-list from 290-RESEARCH.md, re-verified against HEAD of this worktree)
**Analogs found:** 25 / 25 (every new file has a strong analog in the BTC refresh chain; one file, `fx_rates.py`, is a composite of three analogs)
**Tracked-source gate:** every analog path below was checked with `git ls-files` and is tracked. No gitignored mirror is cited.

Line numbers are for this worktree at mapping time; other v1.25 phases edit `routers/cron.py` and the seam rosters, so re-grep by symbol before editing.

## File Classification

### New files

| New file | Role | Data flow | Closest analog | Match |
|---|---|---|---|---|
| `analytics-service/services/fx_rates.py` | service (parsers, fetch chain, reader, write + read-back) | request-response (HTTP in) + CRUD (paged read, insert-only upsert) | `analytics-service/services/benchmark.py` (`read_btc_closes`, `BtcClosesReadError`, `_utc_now`, `_benchmark_client`, cache write at 465-485) + `analytics-service/services/okx_archive_download.py::_transport` (offline-HTTP seam) | role-match (composite) |
| `analytics-service/routers/cron.py` (append `fx_refresh`, `_fx_refresh_once`, `_FX_REFRESH_DEADLINE_S` at END of file) | route / controller | request-response | same file: `benchmark_refresh` / `_benchmark_refresh_once` (3231-3395) | exact |
| `analytics-service/scripts/backfill_eur_fixings.py` | script (operator one-shot) | batch / file-I/O-style windowed fetch + CRUD | `analytics-service/scripts/backfill_btc_benchmark.py` | exact (shape) |
| `src/app/api/cron/refresh-fx/route.ts` | route (Vercel cron) | request-response | `src/app/api/cron/refresh-benchmark/route.ts` | exact (minus the `through < yesterday` check) |
| `src/app/api/cron/refresh-fx/route.test.ts` | test | request-response | `src/app/api/cron/refresh-benchmark/route.test.ts` | exact |
| `analytics-service/tests/fx_fakes.py` | test helper (fake supabase) | CRUD | `analytics-service/tests/test_benchmark_refresh.py::_Query/_FakeTable` (95-210) + `tests/fake_postgrest.py::FakeDb` (gte/lte/range) | role-match (merge of two) |
| `analytics-service/tests/test_fx_rates.py` | test (pure rule + parsers + reader) | transform | `analytics-service/tests/test_benchmark_refresh.py` (fixture style, pinned past clock) | role-match |
| `analytics-service/tests/test_fx_refresh.py` | test (route) | request-response | `analytics-service/tests/test_benchmark_refresh.py` | exact |
| `analytics-service/tests/test_backfill_eur_fixings.py` | test (script) | batch | `analytics-service/tests/test_backfill_btc_benchmark.py` | exact |

### Modified files (roster ripple; every one must move in the same commit as the route)

| File | Edit | Analog row inside the file |
|---|---|---|
| `vercel.json` | add 10th cron `{ "path": "/api/cron/refresh-fx", "schedule": "20 0 * * *" }` | the `refresh-benchmark` entry (last row) |
| `src/lib/resilient-fetch.ts` | `SeamBudgetKey` union + `SEAM_BUDGETS["fx-refresh"]` + `SEAM_ROUTE_BUDGETS[".../refresh-fx/route.ts"]` | `"benchmark-refresh"` (union :482, row :827, route budget :1065) |
| `src/lib/analytics-schemas.ts` | `FxRefreshResponseSchema` | `BenchmarkRefreshResponseSchema` (:186-192) |
| `src/lib/analytics-client.ts` | `refreshFx()` | `refreshBenchmark` (:1230-1241) |
| `src/lib/seam-retry-registry.ts` | `RETRY_AUDIT_NO_ANALYTICS["fx-refresh"]` + docblock counts | `"benchmark-refresh"` entry (:581-584) |
| `src/lib/seam-retry-registry.test.ts` | `EXPECTED_ALL_ANALYTICS_KEYS`, `EXPECTED_ANALYTICS_NO_EVIDENCE` 7 -> 8 | :139, :523 |
| `src/lib/seam-constants.pin.test.ts` | 4 maps + `.toBe(7)` -> 8 | :131, :162, :210, :252 |
| `src/lib/resilient-fetch.wiring.test.ts` | `WRAPPER_PINS`, roster row, `EXPECTED_BOUND_KEYS` | :434-435, :1004-1005, :1030 |
| `src/lib/seam-budgets.invariant.test.ts` | `EXPECTED_ROUTE_BUDGETS` row, `ROUTE_ENTRIES.length` 16 -> 17 | :540-543 |
| `src/lib/seam-log-coverage.test.ts` | `EXPECTED_SEAM_FILES` | sorted list entry for `refresh-benchmark` |
| `src/lib/seam-ratelimit-posture.invariant.test.ts` | `EXPECTED_LIMITER_ROUTES` + `EXPECTED_ROUTE_LIMITERS` (two places) | the `refresh-benchmark` rows |
| `src/lib/api/limiter-ordering.test.ts` | `NO_INPUT` set | `"cron/refresh-benchmark/route.ts"` |
| `src/__tests__/vercel-cron-limits.test.ts` | nine -> ten crons, `MAX_CRONS_ALLOWED = 10` is exactly hit | the literal list |
| `src/lib/seam-venue-vocabulary.invariant.test.ts` | `EXPECTED_EMITTED_CODES` + `"FX_REFRESH_FAILED"`, `DERIVED_FLOOR` | `"BENCHMARK_REFRESH_FAILED"` (:807) |
| `src/lib/wizardErrors.ts` | `VENUE_WIRE_CODES_WITHOUT_VERDICT` row | `BENCHMARK_REFRESH_FAILED` row (:5969-5984) |
| `analytics-service/tests/test_limiter_route_coverage.py` | `NO_LIMITER_QUARANTINE` + `"routers.cron.fx_refresh"` | `"routers.cron.benchmark_refresh"` (:350-357) |
| `analytics-service/docs/STATUS_CONTRACT.md` | row S-33 + tally prose | existing `BENCHMARK_REFRESH_FAILED` row |

No change: `src/lib/database.types.ts`, `docs/architecture/adr-0008-cron-architecture.md`, `tests/test_raw_5xx_census.py`, `tests/test_unbounded_select_census.py` (if the shapes below are followed).

## Pattern Assignments

### `analytics-service/routers/cron.py` (route, request-response) - append at END of file

**Analog:** same file, `benchmark_refresh` + `_benchmark_refresh_once`, lines 3231-3395. The module already imports everything needed (`asyncio`, `logging`, `sentry_sdk`, `date`, `timedelta`, `service_error`, `db_execute`, `get_supabase`, `rows`); add only `from services import fx_rates` (or named imports) next to `from services import benchmark as benchmark_service` (line 16).

**Deadline constant + comment shape** (3231-3240): the constant is a module-level `float`, its comment names the TS budget row and the test that pins the margin.
```python
# ... must stay BELOW the TypeScript seam's budget for this call,
# `SEAM_BUDGETS["benchmark-refresh"].timeoutMs` in `src/lib/resilient-fetch.ts`,
# with margin for the network hop ...
# `tests/test_benchmark_refresh.py` reads that budget and pins the margin.
_BENCHMARK_REFRESH_DEADLINE_S = 80.0
```
FX: `_FX_REFRESH_DEADLINE_S = 85.0` (RESEARCH chain: ECB 55 + Frankfurter 10 + ~20 DB). Keep the name greppable.

**Deadline wrapper** (3302-3322): "today" read ONCE from the pinnable clock, then `wait_for`, `except TimeoutError` is the deadline and nothing else.
```python
today = benchmark_service._utc_today()
try:
    return await asyncio.wait_for(
        _benchmark_refresh_once(today), timeout=_BENCHMARK_REFRESH_DEADLINE_S
    )
except TimeoutError as exc:
    logger.error("benchmark_refresh: exceeded the %ss deadline", _BENCHMARK_REFRESH_DEADLINE_S)
    sentry_sdk.capture_exception(exc)
    raise service_error(
        500,
        "BENCHMARK_REFRESH_FAILED",
        retryable=False,
        detail=("Benchmark refresh failed: exceeded the " f"{_BENCHMARK_REFRESH_DEADLINE_S:g}s deadline"),
    ) from None
```
FX: read today from `fx_rates._utc_now().date()` (new module clock; do NOT reuse `benchmark._utc_now`). Code literal `"FX_REFRESH_FAILED"` as positional arg 1 of every `service_error(...)` (vocabulary scanner reads only that slot). Every `detail` starts with `FX refresh`. Never 503, never a `dependency=`.

**Per-arm service_error shape** (3328-3342, 3363-3393): every arm = `logger.error(<type name only>)` + `sentry_sdk.capture_exception(exc)` (where an exception exists) + `raise service_error(500, CODE, retryable=False, detail=...) from None`.
```python
except Exception as exc:  # noqa: BLE001 - any failure must page, as a 500
    logger.error("benchmark_refresh: refresh raised %s", type(exc).__name__)
    sentry_sdk.capture_exception(exc)
    raise service_error(
        500,
        "BENCHMARK_REFRESH_FAILED",
        retryable=False,
        detail=f"Benchmark refresh failed: {type(exc).__name__}",
    ) from None
```
FX arms to mirror: both sources failed; write failed (`upsert` raised); read-back raised (unverified); read-back mismatch (a); newest fixing over the limit for yesterday (b, calls the SAME `fx_rates.rate_for_day(yesterday, ...)` the reader exports); deadline.

**200 body rests on the table, not on the fetcher** (3363-3395): read back, then compare, then return the table-derived value.
```python
return {"symbol": "BTC", "through": through, "stale": False, "points": int(len(series))}
```
FX return: `{"symbol": "EUR", "through": <newest stored EUR date read back>, "points": <fixings the SOURCE returned, >=1>, "source": "ecb" | "frankfurter"}` (matches `FxRefreshResponseSchema`; `points` is NOT rows inserted).

**Do not copy** `_stored_through`'s `.lt("date", today)` (3222): a fixing dated today is real. Newest-date probe is `.select("date").eq("symbol","EUR").order("date", desc=True).limit(1)` and nothing else.

**Pinned-by-test strings:** `test_benchmark_refresh.py` pins `startswith("Benchmark refresh")` for details; FX twin pins `startswith("FX refresh")`.

---

### `analytics-service/services/fx_rates.py` (service, request-response + CRUD)

**Analogs:** `services/benchmark.py` (reader + clock + write), `services/okx_archive_download.py` (transport seam), `services/db.py::paginated_select`, `services/price_rule.py::usable_price`.

**Imports pattern** (`benchmark.py:1-11`): stdlib then `httpx`, `sentry_sdk`, `postgrest.exceptions.APIError`, then relative `from .db import get_supabase, db_execute, rows`. FX adds `csv`, `io`, `bisect`, `dataclasses`, `decimal`, and `from .db import paginated_select`, `from .price_rule import usable_price`. Full `mypy --strict` applies to `services/`.

**Pinnable clock** (`benchmark.py:187-194`):
```python
def _utc_now() -> datetime:
    """The one wall-clock read in this module, so tests can pin it."""
    return datetime.now(timezone.utc)
```
Own copy in `fx_rates.py`; tests patch `fx_rates._utc_now` to a PAST instant (`datetime(2020,1,2,0,10,tzinfo=utc)` idiom, `test_benchmark_refresh.py:63`).

**Offline HTTP seam** (`okx_archive_download.py:198-200`, used at :299):
```python
def _transport() -> httpx.AsyncBaseTransport | None:
    """Module-level transport seam (tests monkeypatch it). ``None`` is httpx's own."""
    return None
```
FX: `_fx_transport()` -> `httpx.AsyncClient(transport=_fx_transport(), timeout=httpx.Timeout(50.0, connect=10.0))`; tests return `httpx.MockTransport(handler)`. Each source attempt additionally under `asyncio.wait_for` (ECB 55 s total, Frankfurter 10 s) because httpx timeouts are per phase. Existing BTC client for contrast: `httpx.AsyncClient(timeout=30)` at `benchmark.py:106`.

**Unconfigured-store handling** (`benchmark.py:197-206`): `_benchmark_client()` catches ONLY `get_supabase`'s own `RuntimeError`, returns None. The reader turns None into a NAMED error (`benchmark.py:576-580`), never an empty result.

**Named read error + reader skeleton** (`benchmark.py:535-544, 576-625`): error class chains `__cause__`; reader distinguishes "read succeeded, nothing usable" from "read failed"; DB errors tuple `_CACHE_READ_ERRORS = (APIError, httpx.HTTPError, OSError)` (`benchmark.py:30-34`) are logged type/str and re-raised as the named error; any other exception is `logger.error(..., exc_info=True)` + `sentry_sdk.capture_exception` + the same named error.
```python
except _CACHE_READ_ERRORS as e:
    logger.warning("BTC closes read failed: %s", str(e))
    raise BtcClosesReadError("benchmark_prices read failed") from e
except Exception as e:  # noqa: BLE001
    logger.error("BTC closes read raised a non-DB error (%s); no price source.", type(e).__name__, exc_info=True)
    sentry_sdk.capture_exception(e)
    raise BtcClosesReadError("benchmark_prices read raised") from e
```
FX: `FxFixingsReadError(RuntimeError)`; never return `{}` on failure. **Difference from the analog:** do NOT hand-roll the `.limit(1000)` keyset loop (`benchmark.py:584-609`, a "limit-at-cap" residual that reds `test_unbounded_select_census.py`). Use `paginated_select` inside `db_execute` (this is the call shape used at `services/analytics_runner.py:575-586`):
```python
snapshots = await db_execute(
    lambda: paginated_select(
        supabase.table("position_snapshots")
        .select("snapshot_date, symbol, side, size_usd, mark_price")
        .eq("strategy_id", strategy_id),
        order_by=(("snapshot_date", False), ("symbol", False), ("side", False)),
        truncation_hint=f"position_snapshots strategy_id={strategy_id}",
    )
)
```
FX: `supabase.table("benchmark_prices").select("date, close_price").eq("symbol","EUR")` + optional `.gte("date", since)` / `.lte("date", until)`, `order_by=(("date", False),)`, `truncation_hint="benchmark_prices EUR"`. `paginated_select` itself pages with `.range()`, so the fake needs `gte/lte/range`.

**Usable-value rule:** `services/price_rule.py:62-73` `usable_price(value)` returns a float for a finite number > 0 and `None` for a bool/str/non-finite/<=0. It takes a `float`, NOT a `Decimal` or numeric string (a string is "not usable"), so call it on `float(...)` of the stored value or the reader silently drops every row.
```python
def usable_price(value: object) -> float | None:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    if not math.isfinite(value) or value <= 0:
        return None
    return float(value)
```

**Insert-only write** (`benchmark.py:468-479`):
```python
cache_rows = [{"date": d.strftime("%Y-%m-%d"), "symbol": symbol, "close_price": v} for d, v in sorted(to_write.items())]
await db_execute(
    lambda: supabase.table("benchmark_prices")
    .upsert(cache_rows, on_conflict="symbol,date", ignore_duplicates=True)
    .execute()
)
```
FX: `symbol="EUR"`, `close_price=float(Decimal)` (json cannot serialise Decimal; <=4 decimals round-trips), chunks <= 1000 rows, and NO swallow: a write exception propagates to the route's "write failed" arm (the BTC `require_persist` flag exists precisely because the lenient default hid lost writes, `benchmark.py:480-485`).

**Pure rule and parser shapes to copy:** use RESEARCH "Code Examples" (`rate_for_day`, ECB header-name parse) verbatim, with `bisect` on sorted keys; `FX_MAX_CARRY_DAYS = 4`; empty `OBS_VALUE` -> skip + record the date; non-numeric / non-finite / <= 0 -> whole-source `FxSourceError` (fall back), never a partial batch; 0 parsed fixings (incl. the 200 + 0-byte ECB body) -> `FxSourceError`. Compare source vs stored as `Decimal(source_str)` vs `Decimal(str(stored))`, never float `==`. Frankfurter: store under the row's returned `date`, compute the read-back range from `min(returned)`, never filter to the requested window.

---

### `analytics-service/scripts/backfill_eur_fixings.py` (script, batch)

**Analog:** `analytics-service/scripts/backfill_btc_benchmark.py` (209 lines). `scripts/` is outside mypy and the unbounded-select census, but keep it typed.

**Module docstring contract** (1-35): what and why, the product-path statement, the usage line, and the "dates and counts only" line.
```
Usage (service environment supplies SUPABASE_URL / SUPABASE_SERVICE_KEY):
    railway ssh "cd /app && python -m scripts.backfill_btc_benchmark [--dry-run] [--since YYYY-MM-DD]"
Output is dates and counts only: never a URL, key or row id.
```
FX usage line: `railway ssh "cd /app && python -m scripts.backfill_eur_fixings [--dry-run]"`; mark it a PROD write, run only after merge + Railway deploy, by the main session (CONTEXT).

**Imports** (37-48):
```python
from __future__ import annotations
import argparse, asyncio, sys
from datetime import date, timedelta
from typing import NamedTuple
from postgrest.types import CountMethod
from services.db import db_execute, get_supabase, rows
```

**Exact-count read; refuse an unverifiable count** (88-107):
```python
counted = await db_execute(
    lambda: supabase.table("benchmark_prices")
    .select("date", count=CountMethod.exact)
    .eq("symbol", _SYMBOL).limit(1).execute()
)
if counted.count is None:
    raise RuntimeError("... count came back None (count header absent); refusing to print an unverified row count.")
```
**Difference:** keep the `None` raise, but DROP the `count == 0` raise (lines 105-109): an empty EUR table is the expected first state.

**before/after print, main shape, exit codes** (142-143, 167-209): `_fmt(label, rng)` -> `f"{label}: oldest=... newest=... rows=..."`; `async def main(argv: list[str] | None = None) -> int`; `--dry-run` prints plan and `return 0` before any fetch/write; every failed condition prints `FAIL: ...` and `return 1`; bottom `if __name__ == "__main__": sys.exit(asyncio.run(main()))`.

**New relative to the analog (from RESEARCH Backfill):** per-year `startPeriod/endPeriod` windows 1999..current (ECB `Timeout(120)`, 2 attempts, Frankfurter per window as fallback); chunked upsert <= 1000; read-back with `paginated_select` and compare EVERY written row as `Decimal`; assert 0 stored rows on ECB-empty dates; a run whose windows all came from Frankfurter cannot prove empty-day absence and must print `empty-observation check: NOT PROVEN` and exit 1; print `compared=N mismatched=0 ecb_empty_days=M stored_on_empty_days=0` and sample DATES only (no values, no URLs).

---

### `src/app/api/cron/refresh-fx/route.ts` (route, request-response)

**Analog:** `src/app/api/cron/refresh-benchmark/route.ts` (142 lines). Copy the file, change identifiers, and delete the freshness check.

**Imports** (1-15): `NextRequest/NextResponse`, `safeCompare`, the analytics-client wrapper, the five limiter helpers, `NO_STORE_HEADERS`, `scrubSeamError`, `captureToSentry`. FX swaps `refreshBenchmark` -> `refreshFx`.

**Module constants** (48-53):
```ts
export const dynamic = "force-dynamic";
export const maxDuration = 120;   // asserted against SEAM_ROUTE_BUDGETS by seam-budgets.invariant.test
```

**Gate order** (55-86): CRON_SECRET `safeCompare` first (401, limiter NOT consulted) -> `checkLimit(adminActionLimiter, "benchmark-refresh:cron")` -> on `!rl.success`: if `isRateLimitMisconfigured(rl)` then `console.error` + awaited `captureToSentry(new Error(...), { tags: { route, stage: "limiter" }, level: "error" })`; `return rateLimitDenyJson(rl, { headers: NO_STORE_HEADERS })`.
FX identifiers: limiter `"fx-refresh:cron"`, tags `route: "cron.refresh-fx"`.

**The ONE failure arm** (115-138): no `instanceof`, scrubbed console line, awaited Sentry capture, static 502 body.
```ts
} catch (err) {
  console.error("[api/cron/refresh-benchmark] refresh failed:", scrubSeamError(err));
  await captureToSentry(err, { tags: { route: "cron.refresh-benchmark", stage: "refresh" }, level: "error" });
  return NextResponse.json({ ok: false }, { status: 502, headers: NO_STORE_HEADERS });
}
```
FX: `route: "cron.refresh-fx"`, `stage: "refresh"`.

**DO NOT COPY lines 90-105** (the `result.through < yesterday` throw). FX `through` is the newest fixing and is legitimately 1-4 days old; the 4-day rule is owned by the Python service. Success arm logs `through`, `points`, `source` (dates/counts only) and returns `{ ok: true, through, points }`. Exports: `export const GET = handle; export const POST = handle;`.

---

### `src/app/api/cron/refresh-fx/route.test.ts` (test)

**Analog:** `src/app/api/cron/refresh-benchmark/route.test.ts`. Keep: `vi.hoisted` env (`ANALYTICS_SERVICE_KEY`, `INTERNAL_API_TOKEN`, `ANALYTICS_SERVICE_URL`, `CRON_SECRET`), `captureSpy` partial mock of `@/lib/sentry-capture` (only `captureToSentry` replaced), `vi.mock("@/lib/analytics-client", ...)` replacing only `refreshFx`, `routeCaptures()` filtering `tags.route === "cron.refresh-fx"`, pinned fake `Date` only, and the cases: 401 no header / wrong Bearer / unset secret (limiter and service never called), 429 deny, 503 misconfigured (captured with `stage:"limiter"`), identifier `"fx-refresh:cron"`, 200 success, 502 failure arm captures once with `stage:"refresh"`, and the final REAL-seam case (real `refreshFx` -> wrapped real `resilientFetch`, global `fetch` mocked) asserting budget key `fx-refresh` and path `/api/fx-refresh`. **Replace** the "through older than yesterday -> 502" cases with: an OLD-but-valid `through` (e.g. 3 days) still answers 200 (the Sunday/Monday regression guard).

---

### TS seam wiring (touch-list rows)

**`src/lib/resilient-fetch.ts`**
- `SeamBudgetKey` union (:482): append `| "fx-refresh"`.
- `SEAM_BUDGETS["fx-refresh"]` (analog row :827-...): `timeoutMs` MUST be the FIRST key directly after `{`, comment AFTER it (the Python margin test regexes `"<key>":\s*\{\s*timeoutMs:\s*([\d_]+)`). Values: `timeoutMs: 100_000`, `dependencies: []`, `retries: SEAM_RETRIES`, `notes`.
```ts
"benchmark-refresh": {
  timeoutMs: 100_000,
  // Phase 169.2 / plan 02 (D-08, W2) — ...
```
- `SEAM_ROUTE_BUDGETS` (:1061-1068):
```ts
"src/app/api/cron/refresh-benchmark/route.ts": {
  expectedMaxDurationS: 120,
  budgets: [{ key: "benchmark-refresh", calls: 1 }],
},
```
FX twin `"src/app/api/cron/refresh-fx/route.ts"` with `key: "fx-refresh"`. Arithmetic is the same as BTC (100_000 + 12_750 < 120_000) so existing seam arithmetic tests carry over.

**`src/lib/analytics-schemas.ts`** (:186-192): mirror, drop `stale`, add `source`.
```ts
export const BenchmarkRefreshResponseSchema = z.object({
  symbol: z.literal("BTC"),
  through: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  stale: z.literal(false),
  points: z.number().int().positive(),
});
```
FX: `symbol: z.literal("EUR")`, `source: z.enum(["ecb","frankfurter"])`, `points` positive int.

**`src/lib/analytics-client.ts`** (:1230-1241): `tenantId` literal must be dot-free and not `"public"`.
```ts
export async function refreshBenchmark() {
  const data = await analyticsRequest(
    "/api/benchmark-refresh", {},
    { budgetKey: "benchmark-refresh", tenantId: "cron-refresh-benchmark" },
  );
  return parseResponse(BenchmarkRefreshResponseSchema, data, "/api/benchmark-refresh");
```
FX: `refreshFx`, `"/api/fx-refresh"`, `budgetKey: "fx-refresh"`, `tenantId: "cron-refresh-fx"`. Add the matching JSDoc block (the benchmark wrapper's docblock above :1230 names its only caller; keep that claim true for FX).

**`src/lib/seam-retry-registry.ts`** (:581-584): add a no-retry entry, no line coordinates in the evidence text (a test scans for them); update the docblock counts ("Exactly SEVEN" -> EIGHT; "eleven analytics wrappers" -> twelve; the ordinal at :125).
```ts
"benchmark-refresh":
  "refreshBenchmark — non-retried BY DESIGN (Phase 169.2, D-08): the only " +
  "caller is the daily cron, a failed refresh answers non-2xx so Vercel Cron " +
  "alarms, and tomorrow's scheduled run is the retry.",
```

**`src/lib/wizardErrors.ts`** (:5969-5984): new `VENUE_WIRE_CODES_WITHOUT_VERDICT` tuple `["FX_REFRESH_FAILED", "<reason>"]`. Reason > 80 chars, no "todo", states MEASURED reachability: only entry `refreshFx`, only caller `src/app/api/cron/refresh-fx/route.ts`, one catch arm that never reads `seamCode`, no browser receives it. Model on the `BENCHMARK_REFRESH_FAILED` text, with the arm list of the FX route.

**Roster tests** (read each roster's own failure for the real counts; do not trust RESEARCH's 54 / 32 / 17): `seam-constants.pin.test.ts` (4 maps), `resilient-fetch.wiring.test.ts` (`WRAPPER_PINS` ~:434, roster row ~:1004 `{ id: "B-nn", family: "i", key, sites:[{ site: \`${ANALYTICS_CLIENT}::refreshFx\`, path, retry: ANALYTICS_RETRY }] }`, `EXPECTED_BOUND_KEYS` ~:1030, sorted), `seam-budgets.invariant.test.ts` (:540-543 + length), `seam-venue-vocabulary.invariant.test.ts` (sorted `EXPECTED_EMITTED_CODES`, `DERIVED_FLOOR` by the file's own `floor(0.6 x N)` rule, dated lineage note), `seam-log-coverage.test.ts` / `seam-ratelimit-posture.invariant.test.ts` / `limiter-ordering.test.ts` / `vercel-cron-limits.test.ts` (exact-roster edits; zero cron headroom left afterward).

---

### `analytics-service/tests/*` (fake, rule, route, script tests)

**`tests/fx_fakes.py`** - analog `tests/test_benchmark_refresh.py:90-222` (`_Resp`, `_Query`, `_FakeTable`, `table` fixture). Copy `_Query` and extend it; its docstring states the discipline to keep: "A chain method this fake does not implement raises AttributeError, so a new query shape cannot silently read as a pass."
```python
class _Query:
    def select(self, _cols: str) -> "_Query": return self
    def eq(self, col, val): self._filters.append(("eq", col, val)); return self
    def lt(self, col, val): self._filters.append(("lt", col, val)); return self
    def order(self, _col, desc=False): self._desc = desc; return self
    def limit(self, n): self._limit = n; return self
    def upsert(self, payload, *, on_conflict="", ignore_duplicates=False): ...
    def execute(self): ...   # upsert_error / read_error injection; ignore_duplicates skips existing keys; max_rows cap AFTER limit
```
Required ADDITIONS (absent in the analog, needed by `paginated_select` and windowed reads): `gte`, `lte`, `range(start, end)` (honouring `max_rows`), `select(cols, count=...)` returning `.count`. `tests/fake_postgrest.py::FakeDb` already models `gte/lt/lte/range/max_rows` but has no upsert; borrow its range semantics. Store keyed `(symbol, date)`; expose `upserts`, `upsert_kwargs` (assert `on_conflict="symbol,date"` and `ignore_duplicates=True`), `read_error`, `upsert_error`, `max_rows`. Keep the fake serving a store that ALSO holds BTC rows so a symbol-filter regression is visible.

**`tests/test_fx_refresh.py`** - analog `tests/test_benchmark_refresh.py`:
- Pinned clock in the PAST (`_NOW = datetime(2020, 1, 2, 0, 10, tzinfo=timezone.utc)`, :63) patched onto `fx_rates._utc_now`.
- App: `build_test_app(cron_mod.router)` + `TestClient(app, raise_server_exceptions=False)`; `monkeypatch.setattr(cron_mod, "get_supabase", lambda: fake)` and `fx_rates.get_supabase`.
- Network: `httpx.MockTransport` through `_fx_transport`.
- Deadline arm (:589-611): patch `cron_mod._FX_REFRESH_DEADLINE_S` to 0.05, hang the fetch, assert 500, `!= 503`, `"deadline"` in body and log, `capture.assert_called_once()` with `isinstance(args[0], TimeoutError)`.
- Margin pin (:614-626), copy with the key renamed; keep the regex form:
```python
match = re.search(r'"fx-refresh":\s*\{\s*timeoutMs:\s*([\d_]+)', source)
deadline_ms = cron_mod._FX_REFRESH_DEADLINE_S * 1000
assert 0 < deadline_ms <= budget_ms - 10_000, (deadline_ms, budget_ms)
```
- Clock read once (:629-645): advance the pinned clock DURING the mocked fetch, answer must still be 200.
- Middleware (:648-660): drive real `main.app` via `httpx.ASGITransport`, `monkeypatch.setattr(main, "SERVICE_KEY", "a-real-service-key-value")`, expect 401 with the fx function not awaited.
- Assert for every failure arm: status 500, `!= 503`, `detail` starts `FX refresh`, body envelope `retryable:false`, no `dependency`.

**`tests/test_fx_rates.py`** - pure oracle cases (RESEARCH real fixtures): weekend (2026-12-18 Fri -> Sat age 1, Sun 2), Good Friday span (2026-04-02 Thu fixing, D = 2026-04-06 age 4 carried), Christmas (2025-12-24 -> 2025-12-27/28 ages 3-4), 5-day gap -> `None` (synthetic: fixing 2026-12-18, D = 2026-12-23), nothing at or before D -> `None`, a LATER fixing never used, orientation (stored 1.08, EUR 100 -> USD 108), empty `OBS_VALUE` absent not 0, non-numeric/negative -> whole source fails, 0-byte ECB body -> failure, Frankfurter row dated before `from` stored under its own date, reader read failure raises `FxFixingsReadError`, > 1000 rows paged.

**`tests/test_backfill_eur_fixings.py`** - analog `tests/test_backfill_btc_benchmark.py` (docstring declares WHY each test exists; `await bf.main(argv)`, `capsys`, a small STATEFUL fake client so the "after" read reflects the writes; assert dates-and-counts-only output via regex). Cases: `--dry-run` writes nothing and fetches nothing; short write -> exit 1; mismatch -> exit 1; empty-day stored -> exit 1; all-Frankfurter run -> `NOT PROVEN` exit 1; chunking <= 1000 rows.

**`tests/test_limiter_route_coverage.py`** (:350-357): add `"routers.cron.fx_refresh"` to `NO_LIMITER_QUARANTINE` with the same comment shape (cron surface, service-key gated, Vercel cron `/api/cron/refresh-fx`, one table read-back).

## Shared Patterns

### Failure = non-2xx that names FX; a 200 rests on a table read-back
**Source:** `routers/cron.py` 3259-3283 (docstring) and 3363-3393; `route.ts` 28-33.
**Apply to:** `fx_refresh`, `_fx_refresh_once`, the TS route. One Python code (`"FX_REFRESH_FAILED"`), one TS catch arm, Sentry tag `cron.refresh-fx`, never 503 (the TS breaker counts only a 503 and a stale feed must not trip the global breaker).

### Error envelope: always `service_error`, never a raw 5xx
**Source:** `services/error_contract.py` `service_error(status_code, code, *, dependency=None, retryable, retry_after=None, detail=None, correlation_id=None)`.
**Apply to:** every arm in `fx_refresh`. `tests/test_raw_5xx_census.py` AST-forbids `HTTPException`/`JSONResponse` with a literal status >= 500 (no edit needed if only `service_error` is used). The code string must be a LITERAL in argument 1 (vocabulary scanner reads only that slot).

### Log type only, exception to Sentry
**Source:** `cron.py:3335-3336`: `logger.error("...%s", type(exc).__name__)` then `sentry_sdk.capture_exception(exc)`. Upstream messages can carry URLs. TS twin: `scrubSeamError(err)` before `console.error`. Scripts print dates and counts only (public repo; PROD output gets pasted into planning notes).

### Bounded reads only
**Source:** `services/db.py:477` `paginated_select` (inside `db_execute`) for ranges; `.limit(1)` for the newest-date probe. A bare `.limit(1000)` becomes a `limit-at-cap` residual and reds `tests/test_unbounded_select_census.py`.

### Insert-only writes
**Source:** `benchmark.py:475-479`: `.upsert(rows, on_conflict="symbol,date", ignore_duplicates=True)`. The upsert response is not proof (only inserted rows come back); read the table back.

### Clock pinned in the past; "today" read once
**Source:** `benchmark.py:187-194` + `test_benchmark_refresh.py:57-64, 629-645`. Handler reads the clock once before any fetch; a handler that reads real `datetime.now` fails every 200 case.

### Seam wiring, not raw fetch
**Source:** `analytics-client.ts:1230` -> `analyticsRequest(path, {}, { budgetKey, tenantId })`. A raw `fetch` to Railway is refused by the wiring/ESLint guards.

### Timeout chain
ECB 50 s read / 55 s `wait_for` -> Frankfurter 8 s / 10 s -> service deadline 85 s (<= budget - 10 s) -> seam `timeoutMs` 100_000 -> route `maxDuration` 120 (100_000 + 12_750 < 120_000).

### Neuter/restore (PROOF-01) pattern
Record per target the exact edit, command, RED line, GREEN line in the SUMMARY; restore from a BYTE backup (`cp` back, then `cmp`); never `git checkout/restore/stash`. Targets are listed in 290-RESEARCH.md "PROOF-01 neuter targets".

## No Analog Found

| File / piece | Role | Data flow | Reason |
|---|---|---|---|
| ECB csvdata parser + Frankfurter JSON parser inside `fx_rates.py` | transform | request-response | No CSV-by-header-name HTTP parser exists for a price source (Binance/CoinGecko parsers are JSON). Use RESEARCH "Code Examples" and the measured shapes (header line, 0-byte empty window, empty trailing-comma `OBS_VALUE`). |
| `rate_for_day` / `rates_for_days` (bisect carry rule) | utility | transform | `read_btc_closes` returns a `pd.Series` that treats a missing day as missing and never carries (`native_to_usd.py`). The carry-with-fixing-date result type is new; use RESEARCH "Pure day rule". |
| Per-year windowed ECB fetch with Decimal all-rows read-back compare | script logic | batch | The BTC script delegates to the product path (`get_benchmark_returns`) and compares only oldest/newest dates. The windowing and per-row verification are new. |
| Sentry alert RULE that pages a human on tag `route: cron.refresh-fx` | config (external) | n/a | Not in-repo for `cron.refresh-benchmark` either (RESEARCH assumption A1). Not a code task; main session checks the Sentry/Vercel UI. |

## Pitfalls the planner must carry into plan actions

1. Do not copy the `through < yesterday` check into the TS route (red every Sunday/Monday).
2. Do not copy `.lt("date", today)` from `_stored_through` (excludes a real fixing dated today).
3. `usable_price` needs a `float`, not a `Decimal`/str.
4. `timeoutMs` must be the first key of the `fx-refresh` seam row or the Python margin regex finds nothing.
5. Append the new route at the END of `cron.py` (hot file, 7 parallel phases); re-grep `benchmark_refresh` anchors before editing.
6. Deploy skew: Vercel can ship before Railway (one false FX page around 00:20Z); the backfill runs only after the Railway deploy and is a PROD write handed to the main session, never claimed in a plan SUMMARY.
7. Insert-only + read-back equality means a revised ECB value pages nightly until it leaves the 7-day window; the remedy (delete the `(EUR, date)` row as service_role) belongs in the SUMMARY/runbook.

## Metadata

**Analog search scope:** `analytics-service/{routers,services,scripts,tests,docs}`, `src/app/api/cron/refresh-benchmark`, `src/lib/{resilient-fetch,analytics-client,analytics-schemas,seam-*,wizardErrors}*`, `vercel.json`.
**Files read this pass:** `routers/cron.py` (3195-3395), `services/benchmark.py` (186-215, 455-635), `services/db.py` (`paginated_select`), `services/price_rule.py`, `scripts/backfill_btc_benchmark.py` (full), `refresh-benchmark/route.ts` (full) and `route.test.ts` (1-130), `tests/test_benchmark_refresh.py` (1-250, 560-690), `tests/test_backfill_btc_benchmark.py` (1-60), `src/lib/resilient-fetch.ts` (rows), `seam-retry-registry.ts` (rows), `analytics-schemas.ts`, `analytics-client.ts`, `wizardErrors.ts` (row), `test_limiter_route_coverage.py` (row). Roster-test lines were located by grep only, not re-read; the arrival assertions' own failures give the true counts.
**Pattern extraction date:** 2026-12-20

## PATTERN MAPPING COMPLETE
