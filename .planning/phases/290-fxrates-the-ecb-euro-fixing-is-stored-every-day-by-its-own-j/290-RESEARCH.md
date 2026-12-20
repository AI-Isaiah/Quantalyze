# Phase 290: FXRATES - Research

**Researched:** 2026-12-20
**Domain:** Daily ECB EUR/USD fixing storage (FastAPI service route + Vercel cron + seam + backfill script + Python reader)
**Method notes:** the `research-plan`, `classify-confidence` and graphify seam steps were NOT run (no external-docs provider needed beyond one WebFetch of frankfurter.dev); confidence tiers are hand-assigned. `node_modules` is absent in this worktree, so no TS test was run; the Python `test_benchmark_refresh.py` (28 tests) was run and passed. Nothing was committed.
**Confidence:** HIGH on the repo shapes to copy and the touch-list (every file read this session); MEDIUM on source timing (ECB/Frankfurter measured from a laptop and, per CONTEXT, from Railway at 01:05-01:10Z only).

<user_constraints>
## User Constraints (from CONTEXT.md)

### Locked Decisions

#### Storage
- Store fixings as `benchmark_prices` rows with `symbol = 'EUR'`, `date` = the ECB fixing date (TIME_PERIOD), `close_price` = OBS_VALUE (USD per 1 EUR, never inverted). Only real fixings are stored; no carried rows are written. No migration. — **Reversibility:** costly — once PROD holds EUR rows and 291/296 read them, moving to a dedicated table needs a migration under V-3 and a re-point of every reader. Rationale: STACK.md recommends it and the ROADMAP allows it; the table is already service_role-write-only with RLS (`20260406065011_security_hardening.sql`), its PK `(date, symbol)` makes the row date the fixing-date stamp so no new column is needed, and the reader census (below) shows every existing reader filters `symbol = 'BTC'`. PITFALLS.md's "own FX table with its own freshness alert" conflicts; it is set aside because the separate alert is delivered by the separate job (below), and a table adds a migration for no correctness gain. Flag for later: if an auditor ever needs stored carried rows with provenance, that is the trigger for a dedicated table.
- Writes are insert-only (upsert `on_conflict="symbol,date"`, `ignore_duplicates=True`), like the BTC cache. An ECB row whose `OBS_VALUE` is empty is no observation: it is skipped (absent), never written as 0, and never a parse error that drops the batch. A non-numeric or non-positive value is a fetch failure, not a row.

#### Read rule (the one rule 291 will use)
- The rate for calendar day D is the newest stored fixing `f` with `f <= D` and `D - f <= 4` calendar days, returned together with `f` (its fixing date). If no such fixing exists, D has no rate: a named missing result (e.g. `fx_rate_missing`), never $1, never the nearest later fixing, never a silent drop. A failed read of the stored rows raises a named error; it never returns an empty series that looks like "no fixings". — **Reversibility:** costly — 291's converter and the 296 toggle will be built on this contract. Rationale: this is P-4 / F-1 verbatim, with "about 4 days" pinned to exactly 4: the longest legitimate gap is the Thursday before Good Friday through Easter Monday (Thu fixing, Mon is D - f = 4); Christmas (24 Dec fixing through 27 Dec) and New Year (31 Dec through 3 Jan) are 3. A 5-day-old fixing is over the limit.
- ⛔ STACK.md's "FX price rule" rules 2-4 (carry only across Saturdays, Sundays and the six TARGET closing days; a missed Tuesday fetch is immediately missing; a TARGET-calendar-aware alarm) and its "needs a founder ruling" note are SUPERSEDED by F-1, which was collected after that research. No TARGET-calendar code is built. Cheap to revisit because only real fixings are stored and the carry lives only in the reader.
- The carry lives ONLY in the reader (P-4 and the 291 goal: "any carry lives only in the rate read, never in the converter").
- Python only in this phase. The TypeScript twin of the reader is built when a TypeScript consumer exists (296 toggle), against the same oracle cases.

#### Refresh job and alarm
- A new service route of its own (e.g. `POST /api/fx-refresh`, under `/api` so the `X-Service-Key` middleware guards it), a new Vercel cron route (e.g. `/api/cron/refresh-fx`) on its own `vercel.json` schedule after the fixing is published and before the 00:40Z derive (e.g. `20 0 * * *`), through the ONE analytics seam (`analytics-client` caller, its own `SEAM_BUDGETS` / route-budget rows). It is never inside `/api/cron/refresh-benchmark` or `POST /api/benchmark-refresh`. — **Reversibility:** costly — a URL and a cron schedule are contracts (Vercel cron config, seam budget invariants). Rationale: SC-1 and STACK: a FX failure must page as FX, and the BTC handler's 80 s deadline and "BTC stale" 500 must not carry a second meaning.
- Fetch window: from `newest stored EUR fixing - 7 days`; when no EUR row exists, a short recent window (the backfill script, not the job, writes history).
- Source order: ECB Data Portal `csvdata`, `detail=dataonly`, parsed by header name; on any ECB failure (timeout, non-2xx, parse failure) Frankfurter v2 `/v2/rates?base=EUR&quotes=USD&from=…&providers=ecb`, storing each row under the `date` Frankfurter returns (never the requested date). Which source answered is logged.
- The job answers 2xx ONLY when, read back from the table: (a) every fixing the source returned is stored with that value, and (b) the newest stored EUR fixing is young enough that the read rule gives yesterday (UTC) a rate (`yesterday - newest <= 4`). Every other outcome is a non-2xx that names FX: both sources failed, a write failed, a read-back mismatch, or the newest fixing over the limit. Service error code of its own (e.g. `FX_REFRESH_FAILED`, through `service_error`, never a raw 5xx); the Vercel route captures to Sentry with an FX route tag and answers non-2xx, mirroring `refresh-benchmark`'s single failure arm.
- Timeouts are sized from the Railway measurement below, not from STACK's 30 s: ECB uncached requests took 4-40 s and one exceeded 30 s, so the ECB per-request timeout must exceed about 45 s, Frankfurter's can be short, and the chain service deadline < seam `timeoutMs` < route `maxDuration` must hold (the planner picks the numbers and pins them with the existing invariant tests).

#### Backfill
- A script (`analytics-service/scripts/backfill_eur_fixings.py` or similar, modelled on `scripts/backfill_btc_benchmark.py`: `--dry-run`, before/after counts, dates and counts only in output, exit 1 on a failed or short write). Never a migration seed (PITFALLS; `lint-migration-data-dependence`).
- It writes the full ECB series from its start (1999-01-04, about 7.2k rows). It must not depend on one full-history ECB request, which timed out at 90 s from Railway: fetch in windows (e.g. per year) or with a long timeout, Frankfurter as fallback per window.
- It verifies after writing that sampled stored days equal the ECB values exactly (SC-2), and that a day the ECB answers with an empty value is absent.
- ⛔ Running it against PROD is a PROD write and happens only AFTER the ship merges and Railway deploys it. The phase agent does not run it: it hands the exact command to the main session. SC-2's PROD value-for-value check is therefore a post-deploy verification item, never a claim in a plan SUMMARY.

#### Decided autonomously
- [Read rule] Q: "Where does the reader live?" → Selected: "A new module `analytics-service/services/fx_rates.py` (DB-only paged reader like `read_btc_closes`, plus a pure day-rule function the tests drive directly)" — internal module, no callers yet.
- [Read rule] Q: "Reader return shape" → Selected: "per day a (rate, fixing_date) pair or a named missing marker; a dense range helper for 291" — no consumer yet, shape can change freely before 291.
- [Refresh] Q: "Alarm rule without a TARGET calendar" → Selected: "source failure, write/read-back mismatch, or newest fixing over the 4-day limit for yesterday" — alarm logic only, no stored data depends on it.
- [Refresh] Q: "Empty EUR table on first run" → Selected: "fetch a short recent window; history is the script's job" — behaviour of one branch, cheap to change.
- [Backfill] Q: "How far back" → Selected: "full ECB series from 1999-01-04" — rows are deletable by service_role and cost about 7k rows; covers any MT5 or CSV history.
- [Tests] Q: "Test approach" → Selected: "pytest from analytics-service/ with a fake supabase builder and fixed fixture CSV/JSON (no network); oracle cases: weekend, Good Friday-Easter Monday (D - f = 4 carried), 5-day gap (missing), empty OBS_VALUE absent, orientation 1.08 means EUR 1 = USD 1.08; TS seam/cron tests mirror the refresh-benchmark tests" — tests only.

### Claude's Discretion
- Exact route paths, cron minute, budget numbers, module and function names, within the constraints above.

### Deferred Ideas (OUT OF SCOPE)
- TypeScript reader twin and the EUR display toggle: Phase 296.
- Any consumer (MT5 EUR conversion, EUR fiat / EURC / EURI pricing, incomplete-day marker): Phase 291.
- Other ECB currencies (`EXR.D.{CCY}.EUR.SP00.A` crosses): not needed by P-14 (only BTC and EUR are named).
- A dedicated `fx_rates` table with stored carried rows: only if an audit need appears.
</user_constraints>

<phase_requirements>
## Phase Requirements

| ID | Description | Research Support |
|----|-------------|------------------|
| FX-01 | The ECB EUR/USD fixing is stored daily by its own refresh job, with history backfilled, following P-4. | Sections "Service route", "Cron + seam touch-list", "Timeout chain", "Backfill", "Reader", "Validation Architecture" below. Measured ECB/Frankfurter shapes, the full-history carry-age histogram (max 4), and the 14-file TS + 4-file Python touch-list. |
</phase_requirements>

## Summary

Copy the BTC refresh chain end to end (Vercel cron route -> `analytics-client` wrapper -> seam key -> `POST /api/...` in `routers/cron.py` -> table read-back), but give FX its own code at every layer: route `/api/cron/refresh-fx`, wrapper `refreshFx`, seam key `fx-refresh`, service route `POST /api/fx-refresh`, error code `FX_REFRESH_FAILED`, limiter identifier `fx-refresh:cron`, Sentry tag `cron.refresh-fx`. All network and parsing logic goes in a new `analytics-service/services/fx_rates.py` (pure day rule, parsers, chain fetch, paged reader, write + read-back); the route in `routers/cron.py` stays thin and only maps typed errors to `service_error(500, "FX_REFRESH_FAILED", retryable=False, ...)`. No migration, no new package, `database.types.ts` unchanged.

The dominant cost of this phase is not the logic but the **invariant ripple**: adding a 17th seam key, a 10th cron, a new emitted error code and a new un-limited Python route moves roughly 14 TypeScript files and 3 Python files of hand-typed rosters (list below). Each is a pin the repo wants moved in the same commit; none may be relaxed.

Two measured facts shape the design and are not in CONTEXT: (1) over the entire ECB history as served by Frankfurter the carry age (D minus latest fixing at or before D) is exactly 0..4 and never 5 (histogram below), so the 4-day limit is tight and correct, and it is used on 36 historical days; (2) the ECB answers a window with no observations as **HTTP 200, `text/csv`, a 0-byte body (not even a header line)** after 12-27 s, so an empty body must be classified, not parsed.

**Primary recommendation:** Build `services/fx_rates.py` first (pure rule + parsers, oracle-tested), then the service route, then the TS seam wiring with the ripple edits, then the backfill script; chain `ECB 55 s -> Frankfurter 10 s -> service deadline 85 s -> seam timeoutMs 100_000 -> maxDuration 120` (the benchmark magnitudes, so every existing seam arithmetic test carries over unchanged).

## Architectural Responsibility Map

| Capability | Primary Tier | Secondary Tier | Rationale |
|------------|-------------|----------------|-----------|
| Schedule + auth of the nightly trigger | Vercel cron route (Frontend Server) | — | `CRON_SECRET` Bearer gate, limiter, Sentry capture; no work done here. |
| Fetch ECB/Frankfurter, parse, write, read-back, 4-day alarm | API / Backend (analytics-service, Railway) | — | The service owns the 4-day rule and the table proof; the TS route trusts 2xx + schema. |
| Fixing storage | Database (`benchmark_prices`, `symbol='EUR'`) | — | Existing table, no migration. |
| Rate-for-day read rule | API / Backend (`services/fx_rates.py`) | — | Carry lives only in the read; TS twin deferred to 296. |
| History backfill | Operator script on Railway (`railway ssh`) | — | Never a migration seed; PROD write by main session only. |

## Standard Stack

No new packages. [VERIFIED: `analytics-service/requirements.txt:98` `httpx==0.28.1` and `:156` `pandas==3.0.3`; `csv`/`decimal` are stdlib; STACK.md "Installation" also says nothing to install.]

### Core
| Library | Version | Purpose | Why Standard |
|---------|---------|---------|--------------|
| httpx | 0.28.1 (`requirements.txt:98`) | ECB + Frankfurter GETs | Same client as `services/benchmark.py::_fetch_from_binance`; `httpx.MockTransport` is already the repo's offline-test idiom (`tests/test_okx_archive_download.py`, `services/okx_archive_download.py::_transport`). |
| stdlib `csv.DictReader` | Python 3.12 (image) | Parse ECB csvdata by header name | Header-name parsing is a locked decision. |
| stdlib `decimal.Decimal` | — | Exact source-vs-stored comparison | Compare `Decimal(source string)` to `Decimal(str(stored))`, never floats. |
| `services.error_contract.service_error` | in repo | Error envelope | Raw 5xx is forbidden by `tests/test_raw_5xx_census.py`. |
| `services.db.paginated_select` / `db_execute` / `rows` | in repo | Bounded paged reads | The unbounded-select census (below) accepts it without a residual pin. |

### Alternatives Considered
| Instead of | Could Use | Tradeoff |
|------------|-----------|----------|
| New `routers/fx.py` | Route in `routers/cron.py` | A new router needs `main.py` `include_router`, `build_test_app` wiring and re-checks of many `routers/**` scanners; `cron.py` already hosts `benchmark_refresh` and every scanner handles it. `cron.py` is a hot file (7 parallel phases): append the route at the END of the file. |
| Reuse seam key `benchmark-refresh` | New key `fx-refresh` | Locked by CONTEXT ("its own `SEAM_BUDGETS` / route-budget rows"). |

**Package Legitimacy Audit:** n/a. This phase installs no external package (stdlib `csv`/`decimal`, existing `httpx`). No `npm`/`pip` command is run.

**Local vs image Python:** local `python3` is 3.14.3; the Docker image is `python:3.12-slim` and `pyproject.toml` pins `python_version = "3.12"` for mypy. Write 3.12-compatible code. [VERIFIED: `python3 --version`; `analytics-service/Dockerfile` `FROM python:3.12-slim`; `pyproject.toml` `[tool.mypy]`]

## Architecture Patterns

### System Architecture Diagram

```
Vercel cron 00:20Z ──GET Bearer CRON_SECRET──> /api/cron/refresh-fx (route.ts)
   401 on bad secret ─> limiter(adminActionLimiter, "fx-refresh:cron") ─deny→ 429/503
        │ ok
        v
   refreshFx()  ->  analyticsRequest("/api/fx-refresh", budgetKey "fx-refresh")  (ONE seam; breaker; timeoutMs 100_000)
        │ POST + X-Service-Key
        v
 routers/cron.py fx_refresh()  ── asyncio.wait_for(_fx_refresh_once, 85 s) ──timeout──> 500 FX_REFRESH_FAILED
        │
        v
 services/fx_rates.run_refresh(today)
   1. newest stored EUR date  (select date eq symbol order desc limit 1; NO .lt(today))
   2. window start = newest-7d (locked)  |  no EUR row yet: today-14d
   3. fetch chain:  ECB csvdata (≤55 s) ──fail/empty/parse──> Frankfurter v2 providers=ecb (≤10 s) ──fail──> FxFetchError
   4. parse: skip empty OBS_VALUE; non-numeric / <=0 => whole source failed (fallback)
   5. upsert insert-only (symbol,date; ignore_duplicates) in ≤1000-row chunks
   6. READ BACK [min(returned)..] paged; (a) every returned fixing present with equal Decimal
   7. (b) rate_for_day(yesterday, read-back) is not None   (same function the reader exports)
        │ all ok                         │ any other outcome
        v                                v
 200 {symbol:"EUR", through, points, source}     500 service_error(FX_REFRESH_FAILED) + logger.error + sentry capture
        │                                         │
 route.ts: 200 {ok:true}                  route.ts: ONE catch arm: console.error(scrubSeamError) + captureToSentry
                                                  tags {route:"cron.refresh-fx", stage:"refresh"} -> 502 {ok:false}
```

### Recommended Project Structure
```
analytics-service/
├── services/fx_rates.py            # NEW: constants, parsers, fetch chain, reader, write/verify, run_refresh
├── routers/cron.py                 # +fx_refresh route + deadline const (append at END of file)
├── scripts/backfill_eur_fixings.py # NEW (scripts/ is excluded from mypy-strict and the unbounded-select census)
└── tests/ test_fx_rates.py, test_fx_refresh.py, test_backfill_eur_fixings.py, fx_fakes.py (shared fake)
src/app/api/cron/refresh-fx/{route.ts,route.test.ts}   # NEW, copy of refresh-benchmark minus the `through < yesterday` check
```

### Pattern 1: Service route (copy shape, not handler)
Source: `analytics-service/routers/cron.py` `benchmark_refresh` / `_benchmark_refresh_once` / `_stored_through` [VERIFIED: read this session].
- `router = APIRouter(prefix="/api", tags=["cron"])` so `@router.post("/fx-refresh")` is `/api/fx-refresh`; the global `verify_service_key` middleware in `main.py` guards every path except `/health`, `/internal/*`, `/process-key*`, so `/api/fx-refresh` is guarded with no extra code (middleware returns 401/`SERVICE_KEY_UNCONFIGURED` via `service_error_response`). [VERIFIED: `main.py` `verify_service_key`, read lines 508-584]
- Deadline wrapper: `asyncio.wait_for(_fx_refresh_once(today), timeout=_FX_REFRESH_DEADLINE_S)`; `except TimeoutError` -> `logger.error` + `sentry_sdk.capture_exception(exc)` + `raise service_error(500, "FX_REFRESH_FAILED", retryable=False, detail=...) from None`.
- Every arm: `logger.error("fx_refresh: ...", type(exc).__name__)` (type only), `sentry_sdk.capture_exception(exc)`, `raise service_error(500, "FX_REFRESH_FAILED", retryable=False, detail="FX refresh failed: <arm>") from None`. Never 503 (the TS breaker counts only a 503; a stale feed must not trip the global breaker). `dependency` stays `None`, so the TS row `dependencies: []` stays true. [VERIFIED: `service_error` signature `service_error(status_code, code, *, dependency=None, retryable, retry_after=None, detail=None, correlation_id=None)`, `error_contract.py:275-284`; `SERVICE_DEPENDENCIES = {"mt5-gateway","kek","supabase","egress-proxy"}`, `error_contract.py:54-56`]
- **Do not copy `_stored_through`'s `.lt("date", today)`.** It exists because BTC today-rows are partial. An ECB fixing dated today is a real fixing; the reader rule is `f <= D`.
- Per-arm `detail` strings must each start with `FX refresh` (the BTC test pins `startswith("Benchmark refresh")`; mirror it).

### Contract details that must be stated once (they break at execution otherwise)
- **`points`** = the number of fixings the SOURCE returned in the window (parsed, non-empty), always >= 1 on any success path (zero parsed fixings is a source failure). It is NOT "rows inserted": a weekend or holiday run inserts 0 new rows and must still answer 200, so the schema's `.positive()` is correct only under this definition.
- **`through`** = the newest stored EUR fixing date read back from the table (not the source's newest). `source` = `"ecb"` or `"frankfurter"`.
- **Upsert payload type:** `close_price` is sent as a Python `float` (`float(Decimal)`; `json` cannot serialise `Decimal`, and the BTC writer sends a float: `services/benchmark.py:469`). ECB values have at most 4 decimals, so the float round-trips exactly through PostgREST `numeric`.
- **Comparison types:** ECB side `Decimal(<csv string>)`; Frankfurter side `Decimal(str(<json number>))` (its `rate` is a JSON float, there is no source string); stored side `Decimal(str(<value PostgREST returned>))`. Never `float ==`.
- **`usable_price` takes a float, not a `Decimal` or a string.** `services.price_rule.usable_price` returns `None` for anything that is not a bool-free `int`/`float` (its docstring: "a numeric string is not usable"), so call it on `float(...)`, otherwise the reader silently drops every row.
- **`"FX_REFRESH_FAILED"` must appear as a string literal in argument 1 of every `service_error(...)` call.** The vocabulary scanner reads only that slot (`CALLEE_ARG_SLOT`: positional 1 for `service_error`); a constant or helper parameter would hide the code from the roster test. Literal use also leaves the literal-less pin `"analytics-service/routers/cron.py": 1` (`seam-venue-vocabulary.invariant.test.ts`) unchanged.
- **Python has no error-code registry.** `service_error` validates only that `code` is a non-empty string (`error_contract.py:115-116`: `if not code or not code.strip(): raise ValueError("service_error requires a non-empty machine code")`) plus the status/dependency/retry rules. The "registry" is the TypeScript roster described in the touch-list (#14, #15) and the STATUS_CONTRACT row.

### Pattern 2: TS cron route (copy `src/app/api/cron/refresh-benchmark/route.ts`)
Keep: `dynamic = "force-dynamic"`, `export const maxDuration = 120`, `safeCompare` CRON_SECRET gate first (401, limiter NOT consulted), `checkLimit(adminActionLimiter, "fx-refresh:cron")` second (`isRateLimitMisconfigured` -> `console.error` + `captureToSentry` `stage:"limiter"`), `rateLimitDenyJson(rl, { headers: NO_STORE_HEADERS })`, then ONE try/catch: `console.error("[api/cron/refresh-fx] refresh failed:", scrubSeamError(err))` + `await captureToSentry(err, { tags: { route: "cron.refresh-fx", stage: "refresh" }, level: "error" })` + `502 { ok: false }`. Export `GET` and `POST`.
**Do NOT copy the `result.through < yesterday` check.** FX `through` is the newest fixing date and is legitimately 1-4 days old (every Sunday/Monday it would page falsely). The 4-day rule is owned by the service; the route trusts 2xx + the zod schema. Log `through`, `points`, `source` on success (dates and counts only).

### Pattern 3: Reader (`read_btc_closes` shape, bounded)
Source: `services/benchmark.py::read_btc_closes`, `BtcClosesReadError` [VERIFIED: read this session]. Copy: named read error with `__cause__` chained, "None/empty-and-named vs raised" distinction, drop non-finite/non-positive closes (reuse `services.price_rule.usable_price`), `_benchmark_client()`-style unconfigured-store -> named error. **Difference:** page with `paginated_select` (not a hand `.limit(1000)`) so the Python unbounded-select census needs no pin move (see Pitfall 7).

Proposed reader surface (names are discretionary; shape is what 291 needs):
```python
FX_SYMBOL = "EUR"
FX_MAX_CARRY_DAYS = 4                         # P-4 / F-1, exactly 4
FX_RATE_MISSING = "fx_rate_missing"
@dataclass(frozen=True)
class FxRate: rate: float; fixing_date: date  # rate = USD per 1 EUR
def rate_for_day(day: date, fixings: Mapping[date, float]) -> FxRate | None   # pure; None == fx_rate_missing
def rates_for_days(days: Iterable[date], fixings) -> dict[date, FxRate | None] # dense helper
class FxFixingsReadError(RuntimeError): ...
async def read_eur_fixings(*, since: date | None = None, until: date | None = None) -> dict[date, float]
```
**How 291 will call it (enough to shape the surface, not planned here).** Today BTC is consumed as a whole-history `pd.Series`: `read_btc_closes()` (callers `services/strategy_matching.py:62`, `services/allocator_positions.py:1395`, `services/job_worker.py:11058` and `:12027`) is passed to `convert_native_returns_to_usd(series, unit, btc_closes: pd.Series | None)` in `services/native_to_usd.py`, which treats a day with no close as missing and never bridges it. STACK.md's "reuse the `pd.Series` shape" cannot carry a carry-with-fixing-date, so the reader returns `dict[date, float]` (it must keep the fixing dates) and 291 asks `rates_for_days(range, fixings)` for a dense per-calendar-day `FxRate | None`; if a converter wants a Series it is built from that dense result, so the carry stays in the reader. Provide a thin `eur_fixings_series(fixings) -> pd.Series` (DatetimeIndex, name `"EUR"`, float) only if the plan wants parity with `read_btc_closes`; it is not required by FX-01.

A caller reading a range must pass `since = first_day - FX_MAX_CARRY_DAYS` so the first days of the range can carry; document that in the docstring (a fixing 3 days before the range start is invisible otherwise). `rate_for_day` must pick the newest `f <= D` (bisect on sorted keys), never a later one, and return `None` when `D - f > FX_MAX_CARRY_DAYS`. The nightly alarm (b) calls this SAME function on yesterday (one rule, two callers).

### Anti-Patterns to Avoid
- **Parsing ECB with a fixed column index or `float(v or 0)`:** header-name parse, empty = skip.
- **Storing under the requested date for Frankfurter, or filtering Frankfurter rows by the window:** it may return a date BEFORE `from` (measured below); store under the returned date and never drop it.
- **Trusting the upsert response / the fetcher return as proof:** `ignore_duplicates=True` returns only inserted rows; the 200 rests on the read-back.
- **A second 4-day implementation in TS:** the route trusts the service (decided here to avoid cross-language drift).

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| Error envelope | `HTTPException(500, ...)` | `service_error(500, "FX_REFRESH_FAILED", retryable=False, ...)` | `tests/test_raw_5xx_census.py` quarantine may only shrink. |
| Paged DB read | `.limit(1000)` loop | `services.db.paginated_select(builder, order_by=(("date", False),))` inside `db_execute` | PostgREST `max_rows` is 1000; the census treats `paginated_select` as bounded with no residual. |
| Usable-value test | own `> 0` checks | `services.price_rule.usable_price` (finite number > 0, not bool) | Same "named gap, never 0" rule already stated there. |
| Offline HTTP in tests | `unittest.mock` on httpx internals | module-level `_transport()` seam returning `None` in prod, `httpx.MockTransport(handler)` in tests | Repo idiom (`okx_archive_download._transport`). |
| Seam wiring | a raw `fetch` to Railway | `analyticsRequest(path, body, { budgetKey: "fx-refresh", tenantId: "cron-refresh-fx" })` | Raw fetch is refused by the wiring/ESLint guards; tenant literal must be dot-free and not `"public"`. |
| TARGET calendar / Easter | any date library | nothing | Superseded by F-1: only the 4-day rule exists. |

**Key insight:** every "obvious small thing" here (paging, 5xx, tenant literal, seam budget) already has a gate that fails loudly; copying the BTC chain is cheaper than inventing.

## Measured source facts (this session, 2026-12-20, from the laptop; Railway numbers are CONTEXT's)

**ECB csvdata** (`https://data-api.ecb.europa.eu/service/data/EXR/D.USD.EUR.SP00.A?format=csvdata&detail=dataonly&startPeriod=2026-12-10`) [VERIFIED: curl, this session]:
```
KEY,FREQ,CURRENCY,CURRENCY_DENOM,EXR_TYPE,EXR_SUFFIX,TIME_PERIOD,OBS_VALUE
EXR.D.USD.EUR.SP00.A,D,USD,EUR,SP00,A,2026-12-10,1.0855
...
EXR.D.USD.EUR.SP00.A,D,USD,EUR,SP00,A,2026-12-18,1.0704
```
- Empty observation: `EXR.D.USD.EUR.SP00.A,D,USD,EUR,SP00,A,1999-12-31,` (trailing comma, empty `OBS_VALUE`); one in the 1999 window (260 data lines). `endPeriod` works (per-year windows). 1999 window took 21.7 s uncached.
- **Empty window = HTTP 200, `content-type: text/csv`, body 0 bytes, no header line** (weekend-only `startPeriod=2026-12-19&endPeriod=2026-12-20`: 26.8 s on the second attempt, response headers captured; `startPeriod=2027-01-01`: 12.1 s; `startPeriod=2027-01-02`: 200, 0 bytes). The FIRST weekend-only attempt returned no response at all (curl HTTP 000, timed out at 60.2 s under a 90 s limit, i.e. a client-side `-m 60` limit): another datapoint that the ECB host sometimes exceeds 60 s, so the 55 s total bound can lose to it and Frankfurter must carry those nights. `csv.DictReader` yields zero rows with no exception, so "no rows" must be an explicit classification. For the nightly job the window always contains the known newest stored fixing (`newest-7d`), so 0 rows = source failure -> fall back to Frankfurter. For a first-run (no EUR row, `today-14d` window) 0 rows is also failure (14 days always hold a fixing).
- Headers include `last-modified: Fri, 18 Dec 2026 14:57:00 GMT` (fixing publication ~15:00 UTC; the 00:20Z cron sees it). `cache-control: max-age=30`; server `myracloud` (WAF/CDN, the likely cause of the 4-40 s variance).

**Frankfurter v2** (`https://api.frankfurter.dev/v2/rates?base=EUR&quotes=USD&from=2026-12-10&providers=ecb`) [VERIFIED: curl this session + https://frankfurter.dev/docs/ for params; the docs page does NOT document the JSON response shape, the shape below is measured]:
```
[{"date":"2026-12-10","base":"EUR","quote":"USD","rate":1.0855}, ... ]
```
A bare JSON array, `rate` a JSON number (float), 0.5 s. Params confirmed by docs: `base`, `quotes`, `date`, `from`/`to`, `providers`, `group`, `expand`; `.csv` suffix / `Accept: text/csv` / NDJSON available.
- Weekend behaviour: `from=2026-12-19` (a Saturday) returned a single row dated **2026-12-18**; `date=2026-12-19` likewise. A returned `date` can precede `from`.
- 1999-12-31 (ECB-empty) is absent from Frankfurter (`1999-12-30` then `2000-01-03`), consistent with "empty = no observation".
- Full history `from=1999-01-01`: 7161 rows, 450 KB, first `1999-01-04 = 1.1789`, last `2026-12-18 = 1.0704`, strictly ascending, all `base=EUR quote=USD`, all `rate` floats, 0.2 s (CONTEXT measured 6.5 s from Railway).

**Carry-age histogram over the whole history** [VERIFIED: computed in the scratchpad from the Frankfurter full-history response above; measures Frankfurter's `providers=ecb` series, which CONTEXT shows equals the ECB's at the ends and 7 recent days]: for every calendar day 1999-01-04..2026-12-18, `D - (latest fixing <= D)` = 0: 7161 days, 1: 1489, 2: 1466, 3: 59, 4: 36, **5+: 0**. Consecutive-fixing gaps: 1:5671, 2:23, 3:1407, 4:23, 5:36. So `FX_MAX_CARRY_DAYS = 4` is exactly tight (36 historical days sit at 4). Real fixtures for the oracle (all from this series): 2026-04-02 (Thu) -> next 2026-04-07 (Good Friday 04-03 .. Easter Monday 04-06 = ages 1..4); 2025-12-24 -> 2025-12-29 (Christmas span, ages 1..4); 2026-12-18 (Fri) -> Sat 1, Sun 2. A 5-day case does not occur in real data, so the over-limit test is synthetic (e.g. fixing 2026-12-18, D = 2026-12-23).

## Timeout chain (concrete proposal)

| Layer | Value | Why |
|-------|-------|-----|
| ECB attempt | `httpx.Timeout(50.0, connect=10.0)` AND `asyncio.wait_for(..., 55)` | Worst measured 39.8 s; httpx timeouts are per phase, so the `wait_for` is the total bound. |
| Frankfurter attempt | `httpx.Timeout(8.0, connect=5.0)` AND `asyncio.wait_for(..., 10)` | Measured 0.1-6.5 s for 7161 rows; the nightly asks ~10. |
| Service deadline `_FX_REFRESH_DEADLINE_S` | `85.0` | 55 + 10 = 65 s of network + ~20 s for three DB calls (newest read, upsert, read-back). The outer deadline MUST NOT be below 65 s or it cancels before Frankfurter runs. |
| Seam `SEAM_BUDGETS["fx-refresh"].timeoutMs` | `100_000`, `dependencies: []`, `retries: SEAM_RETRIES` (0) | Same as `benchmark-refresh`. |
| Route `maxDuration` / `expectedMaxDurationS` | `120` | 100_000 + failing-state breaker-store round 12_750 = 112_750 < 120_000 (`seam-budgets.invariant.test.ts` SC-4b). |

In-repo `maxDuration` fact: the project default function ceiling is 300 s (`{ fluid: true, functionDefaultTimeout: 300 }`, recorded as VERIFIED 2026-07-25 in the `SEAM_ROUTE_BUDGETS` docblock of `src/lib/resilient-fetch.ts`) [CITED: that docblock]; a route's own `export const maxDuration = 120` sits under it and `seam-budgets.invariant.test.ts` reads each route file from disk and requires the value to equal `expectedMaxDurationS`. Vercel Pro cron limit 40 [CITED: comment in `vercel-cron-limits.test.ts`]; no other in-repo plan limit was found.

Existing invariants this satisfies unchanged: A-25's longest request lifetime stays `validate-key-serialized` at 120_000 (new row is shorter) [VERIFIED: `seam-constants.pin.test.ts:672-684` Read: `(1 + row.retries) * row.timeoutMs + (row.retries > 0 ? WORST_CASE_RETRY_INTERVAL_MS : 0)`, max over rows; `validate-key-serialized` is 120_000 in `EXPECTED_TIMEOUT_MS`]; the Python margin test pattern requires `deadline_ms <= budget_ms - 10_000` (85_000 <= 90_000).
⚠️ The margin test finds the budget with `re.search(r'"benchmark-refresh":\s*\{\s*timeoutMs:\s*([\d_]+)', source)`. Copy it for `"fx-refresh"` and keep **`timeoutMs` as the FIRST key of the row, directly after `{`** (the BTC row puts its explanatory comment AFTER `timeoutMs`; do the same, or the regex misses).

## Cron + seam touch-list (every file that must learn the new route)

TypeScript (all read this session; edit in ONE commit with the route):
| # | File | Edit |
|---|------|------|
| 1 | `vercel.json` | add `{ "path": "/api/cron/refresh-fx", "schedule": "20 0 * * *" }` (10th cron; chain is benchmark 00:05Z, cron-sync-trades 00:10Z, derive 00:40Z per `docs/architecture/adr-0008-cron-architecture.md`). |
| 2 | `src/lib/resilient-fetch.ts` | `SeamBudgetKey` union (+`"fx-refresh"`), `SEAM_BUDGETS["fx-refresh"]` row, `SEAM_ROUTE_BUDGETS["src/app/api/cron/refresh-fx/route.ts"] = { expectedMaxDurationS: 120, budgets: [{ key: "fx-refresh", calls: 1 }] }`. |
| 3 | `src/lib/analytics-schemas.ts` | `FxRefreshResponseSchema = z.object({ symbol: z.literal("EUR"), through: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), points: z.number().int().positive(), source: z.enum(["ecb","frankfurter"]) })` (mirror of `BenchmarkRefreshResponseSchema`, no `stale`). |
| 4 | `src/lib/analytics-client.ts` | `refreshFx()` = `analyticsRequest("/api/fx-refresh", {}, { budgetKey: "fx-refresh", tenantId: "cron-refresh-fx" })` + `parseResponse(FxRefreshResponseSchema, data, "/api/fx-refresh")`. |
| 5 | `src/lib/seam-retry-registry.ts` | `RETRY_AUDIT_NO_ANALYTICS["fx-refresh"]` (NO verdict, tomorrow's run is the retry); update the docblocks ("Exactly SEVEN" -> EIGHT; "all eleven analytics wrappers" -> twelve). Keep citations free of line coordinates (a `[D-06 / SC-H]` test scans evidence strings). |
| 6 | `src/lib/seam-retry-registry.test.ts` | `EXPECTED_ALL_ANALYTICS_KEYS` (sorted: `"benchmark-refresh","bridge","encrypt-key","fx-refresh","match-eval",...`), `EXPECTED_ANALYTICS_NO_EVIDENCE` 7 -> 8, the "ALL eleven wrappers" test title/assert. |
| 7 | `src/lib/seam-constants.pin.test.ts` | `EXPECTED_TIMEOUT_MS`, `EXPECTED_BUDGET_KEYS`, `EXPECTED_DEPENDENCIES`, `EXPECTED_RETRIES` each gain `fx-refresh`; `Object.keys(RETRY_AUDIT_NO_ANALYTICS).length` `.toBe(7)` -> 8 and its message. |
| 8 | `src/lib/resilient-fetch.wiring.test.ts` | new `WRAPPER_PINS` entry (wrapper `refreshFx`, budgetKey `fx-refresh`, path `/api/fx-refresh`), new roster row (next free `B-nn`, family `i`, retry `ANALYTICS_RETRY`), `EXPECTED_BOUND_KEYS` +`fx-refresh` (sorted). |
| 9 | `src/lib/seam-budgets.invariant.test.ts` | `EXPECTED_ROUTE_BUDGETS` row; `ROUTE_ENTRIES.length` `.toBe(16)` -> 17 (and the prose "16 routes"). |
| 10 | `src/lib/seam-log-coverage.test.ts` | `EXPECTED_SEAM_FILES` + `src/app/api/cron/refresh-fx/route.ts` (sorted position; route must pass caught values through `scrubSeamError`). |
| 11 | `src/lib/seam-ratelimit-posture.invariant.test.ts` | `EXPECTED_LIMITER_ROUTES` + route, `EXPECTED_ROUTE_LIMITERS` + `["src/app/api/cron/refresh-fx/route.ts", ["adminActionLimiter"]]` (two places). `NO_LIMITER_QUARANTINE` stays `[]`. |
| 12 | `src/lib/api/limiter-ordering.test.ts` | `NO_INPUT` set + `"cron/refresh-fx/route.ts"`. |
| 13 | `src/__tests__/vercel-cron-limits.test.ts` | the "exactly the nine production crons" literal -> ten (add `"/api/cron/refresh-fx"`), title. `MAX_CRONS_ALLOWED = 10` is exactly hit (`toBeLessThanOrEqual(10)` passes; the separate test pins the constant at 10). **Zero headroom after this phase**: the next cron needs a reviewed bump of that constant. Pro plan limit is 40 [CITED: comment in that file, Pro upgrade 2026-04-29]. |
| 14 | `src/lib/seam-venue-vocabulary.invariant.test.ts` | `EXPECTED_EMITTED_CODES` + `"FX_REFRESH_FAILED"` (sorted; roster 53 -> 54); `DERIVED_FLOOR` 31 -> 32 by the file's own rule `floor(0.6 x N)` = floor(32.4) = 32, with a dated "31 -> 32" note in the lineage docblock (read the arrival assertion's own failure for the real derived count; do not trust 54). |
| 15 | `src/lib/wizardErrors.ts` | `VENUE_WIRE_CODES_WITHOUT_VERDICT` row for `FX_REFRESH_FAILED`: reason > 80 chars, no "todo", states MEASURED reachability (only entry `refreshFx`, only caller the cron route, one catch arm that never reads `seamCode`, no browser receives it). Model: the `BENCHMARK_REFRESH_FAILED` row. |

Python:
| # | File | Edit |
|---|------|------|
| P1 | `analytics-service/tests/test_limiter_route_coverage.py` | `NO_LIMITER_QUARANTINE` + `"routers.cron.fx_refresh"` with the same comment shape as `benchmark_refresh` (equality assertion: a missing entry reds the file). |
| P2 | `analytics-service/docs/STATUS_CONTRACT.md` | new row S-33 in §7 (FX_REFRESH_FAILED, 500, `retryable:false`, no `dependency`, one code for all arms) and the tally prose. Documentation: no test I found opens this file (tests that mention it cite it in comments/docstrings only; grep for `read_text`/`open`/`readFileSync` on its path found none), but re-run the full suite. |
| P3 | `analytics-service/tests/test_raw_5xx_census.py` | **No edit** if only `service_error` is used (verified mechanism: AST census of `HTTPException`/`JSONResponse` constructors with literal status >= 500). Use no direct `HTTPException(5xx)`. |

Docs/ship: do NOT edit `docs/architecture/adr-0008-cron-architecture.md` casually: `src/__tests__/adr-0008.test.ts` pins its section headings, the `cron-sync-trades` inventory row (`10 0 * * *`, `/api/cron-sync`, `pg_cron`) and a list of stale-phrase needles that each need a dated note. The ADR inventories pg_cron jobs, not Vercel crons, so FX needs no ADR change; if the planner adds a note anyway, run `npx vitest run src/__tests__/adr-0008.test.ts`. CHANGELOG entry + VERSION/package.json bump per CLAUDE.md "CHANGELOG discipline" (never `npm version`). `src/lib/database.types.ts`: **no change** (`benchmark_prices` Row/Insert already `{close_price:number,date:string,symbol:string}`; no schema change) [VERIFIED: `database.types.ts:594-611` Read this session, `Row: { close_price: number  date: string  symbol: string }`; `supabase/schema/baseline.sql:14820-14824` Read, `"close_price" numeric NOT NULL`; PK `("date", "symbol")` and the `benchmark_prices_read ... USING (true)` / service_role write policies seen by grep at `baseline.sql` ~17105 and ~19066-19089, not re-Read].
Other readers: CONTEXT's census (every reader filters `symbol='BTC'`) was re-sampled: `benchmark-source.ts` `.eq("symbol", symbol)`, `benchmark-read.ts` first-date probe `.eq("symbol","BTC")`, `capture-btc.sql` — consistent. TS `BenchmarkSymbol = "BTC"` widening (STACK.md) is NOT needed in this phase (no TS reader).

## Test infrastructure (how this repo fakes things)

- **Supabase fake for benchmark tables:** `tests/test_benchmark_refresh.py::_FakeTable/_Query` (in-memory `store[(symbol,date)]`, models `select/eq/lt/order/limit/upsert(on_conflict, ignore_duplicates)`, `max_rows` cap, injectable `read_error`/`upsert_error`), patched at `cron_mod.get_supabase` and `benchmark_mod.get_supabase`. It lacks `gte/lte/range`, which `paginated_select` and a window read need. `tests/fake_postgrest.py::FakeDb` has `gte/lt/lte/range/max_rows` but **no upsert**. Recommendation: write ONE new shared `tests/fx_fakes.py` (copy `_Query` + add `gte`, `lte`, `range`, `select(..., count=)`), importable by 290's three test files and by 291 later.
- **HTTP fake:** `httpx.MockTransport` through a module-level `_fx_transport()` seam in `services/fx_rates.py` (prod returns `None`). Fixture CSV/JSON as inline strings: real header, a normal row, an empty `OBS_VALUE` row, a non-numeric row, a negative row; Frankfurter array with a date earlier than `from`.
- **Clock:** module-level `_utc_now()` in `fx_rates.py`, patched in tests (pin in the PAST like `_NOW = datetime(2020,1,2,0,10,tzinfo=utc)`, so a handler reading the real clock fails).
- **App:** `tests.app_factory.build_test_app(cron_mod.router)` + `TestClient(app, raise_server_exceptions=False)`; service-key case drives real `main.app` with `httpx.ASGITransport` and `monkeypatch.setattr(main, "SERVICE_KEY", ...)` -> 401 with the route function mocked-not-awaited (copy `test_missing_service_key_is_refused_by_the_middleware`).
- **Existing tests to model:** `test_benchmark_refresh.py` (28 tests, all pass in this worktree, 8.35 s) including `test_deadline_sits_below_the_typescript_seam_budget` (copy for `fx-refresh`) and `test_today_is_read_once_before_the_fetch`; `test_backfill_btc_benchmark.py` for the script (`await bf.main(argv)`, `capsys`, fake client with write recording).
- **mypy:** CI runs `mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py` from `analytics-service/` (`ci.yml` step "Type gate"); `scripts/` and `tests/` are not in the command. pandas is untyped (`ignore_missing_imports`). Local `mypy 2.0.0` is installed. Type `fx_rates.py` fully (rows are `Row`/`dict[str, Any]` from `services.db`).
- **Unbounded-select census (new gate found):** `tests/test_unbounded_select_census.py` AST-walks `analytics-service/**` except `tests`, `scripts` (EXCLUDED_DIRS). Any new `.table(...).select(...)` in `services/` or `routers/` must be bounded: `.limit(n)` with a resolvable `n`, `.range`, or an argument to `paginated_select`. A `.limit(1000)` is a "limit-at-cap" residual and `RESIDUAL_PINS = {"limit-at-cap": 6, "limit-unresolved": 8}` would fail until moved. Use `paginated_select` for ranges and `.limit(1)` for the newest-date probe.
- **Tests that pin `benchmark_prices` symbols/row counts:** `tests/test_benchmark_extras.py`, `test_benchmark_since_census.py` (reads `cron.py`; pins that only `_benchmark_refresh_once` omits `since` — unaffected because the FX route never calls `get_benchmark_returns`), `test_correlation_residue_sites.py`, `test_derive_allocator_equity_job.py`, `test_native_to_usd.py` all use BTC fakes with their own tables; EUR rows exist only in the new fakes, so none is disturbed. TS: `src/lib/queries.benchmark-feed.test.ts`, `benchmark-source.test.ts` use their own mocks. PROD holds only BTC (CONTEXT).

## Backfill script (shape and run)

Model: `analytics-service/scripts/backfill_btc_benchmark.py` (`argparse --dry-run`, `before:`/`after:` lines of `oldest= newest= rows=`, `RuntimeError` on a count of `None` or 0, exit 1 on any failed condition, dates and counts only; `await main(argv) -> int`; `if __name__ == "__main__": sys.exit(asyncio.run(main()))`).
Run (hand to the main session, only after merge + Railway deploy; PROD write): `railway ssh "cd /app && python -m scripts.backfill_eur_fixings --dry-run"`, then without `--dry-run`. `WORKDIR /app` and `COPY . .` put `scripts/` in the image [VERIFIED: Dockerfile].

Shape:
1. `before:` read (count exact, oldest, newest; an empty EUR table is the expected first state, so unlike the BTC script do NOT raise on count 0, but still raise on `count is None`).
2. Windows: one per calendar year 1999..current via `startPeriod=YYYY-01-01&endPeriod=YYYY-12-31` (a year took 21.7 s uncached; one request is the only ECB form that avoids the >90 s full-history timeout). Per window: ECB with `Timeout(120)`, 2 attempts, then Frankfurter `from=…&to=…&providers=ecb` for that window. Print `window=YYYY source=ecb|frankfurter rows=N empty=M` (counts only).
3. Collect every parsed row AND every empty-`OBS_VALUE` date (from ECB windows only). Upsert insert-only in chunks of <= 1000 rows (PostgREST caps responses at `max_rows` 1000; a single 7.2k-row upsert is a payload risk).
4. After writing, read the whole EUR range back with `paginated_select` (8 pages) and compare **every** written row `Decimal(str(stored)) == Decimal(source_string)` (stronger than sampling), then assert **0 stored rows** on any ECB-empty date, and print `compared=N mismatched=0 ecb_empty_days=M stored_on_empty_days=0` plus 5 named sample dates (first 1999-01-04, a Good-Friday-span day, last) as dates only, no values. Exit 1 on any mismatch, any short write (stored count < expected distinct dates), any window with no source.
5. A run whose windows all came from Frankfurter **cannot prove** empty-observation absence (Frankfurter silently omits them) and must exit 1 on that check, not pass it; require at least the windows containing known empties to have come from the ECB, or print `empty-observation check: NOT PROVEN` and exit 1.
6. Frankfurter-only mode (one 0.2-6.5 s full-history call) is a legitimate emergency fallback for the rows, never for the empty-day proof.
`scripts/` is outside mypy and the unbounded-select census, but keep it typed anyway. The PROD value-for-value verification (SC-2) is a post-deploy item recorded by the main session; the plan SUMMARY must not claim it.

## Common Pitfalls

### Pitfall 1: Copying the `through < yesterday` TS check
**Goes wrong:** `through` is the fixing date; Sunday/Monday runs have `through` 2-3 days old and would 502 every weekend. **Avoid:** TS route trusts 2xx + schema; the Python `rate_for_day(yesterday)` check owns the alarm. **Warning sign:** a red Sunday cron.

### Pitfall 2: Copying `.lt("date", today)` in the stored-date read
A real fixing dated today (any run after ~15:00 UTC, e.g. a manual `POST`) is excluded and the job reads "not current". Use `order desc limit 1` with no date filter.

### Pitfall 3: Outer deadline shorter than the chain
`httpx` timeouts are per phase; a stalled ECB read plus the default outer 80 s would cancel before Frankfurter starts. Bound each source with its own `asyncio.wait_for` (55 s / 10 s) and keep the deadline at 85 s.

### Pitfall 4: Empty ECB body treated as success or as a parse crash
0 bytes, HTTP 200. `DictReader` returns no rows silently. Classify "zero parsed fixings" as an ECB failure (fallback), and "non-empty body with no `TIME_PERIOD`/`OBS_VALUE` header" as a parse failure. A mixed batch with one non-numeric/non-positive value is a whole-source failure (locked: "a fetch failure, not a row"), not a partial write.

### Pitfall 5: Insert-only + read-back equality means a revision pages every night
If an already-stored date differs from today's source value (ECB revision, or an earlier Frankfurter-written row disagreeing with the ECB), `ignore_duplicates` keeps the old value and read-back (a) fails each night until the date leaves the 7-day window, then goes silent forever. **Remedy to document in the runbook/SUMMARY:** confirm the ECB value, delete the stored `(symbol='EUR', date)` row (service_role) and let the next run rewrite it. Compare as `Decimal` of the source string vs `Decimal(str(stored))`; never `float ==`.

### Pitfall 6: Frankfurter date handling
Returned `date` can precede `from` (measured). Store each row under its own returned date; compute the read-back range from `min(returned)`, never from the requested `from`; never drop rows outside the requested window.

### Pitfall 7: Python unbounded-select census
See Test infrastructure. A bare `.limit(1000)` read adds a residual and reds `test_unbounded_select_census.py`.

### Pitfall 8: Deploy skew
Vercel (cron + route) can ship before Railway (service route). A merge landing around 00:20Z gives one false FX page (404 -> 502). The backfill must run after the Railway deploy; the first nightly run on an empty table fetches `today-14d` and is harmless (insert-only) before or after the backfill. State both in the hand-off.

### Pitfall 9: `through`/yesterday arithmetic across 00:00Z
Read "today" ONCE before the fetch from the pinnable `_utc_now()` (BTC `IN-02` lesson) so a run crossing midnight cannot demand a day the fetch never aimed at.

## Code Examples

### Pure day rule (oracle target)
```python
# Source: derived from CONTEXT "Read rule"; measured histogram above (max age 4)
def rate_for_day(day: date, fixings: Mapping[date, float]) -> FxRate | None:
    best = max((d for d in fixings if d <= day), default=None)   # use bisect on a sorted list in the real code
    if best is None or (day - best).days > FX_MAX_CARRY_DAYS:
        return None                                              # fx_rate_missing, never 1.0, never a later fixing
    return FxRate(rate=fixings[best], fixing_date=best)
```

### ECB parse by header name, empty = absent
```python
# Source: measured csvdata shape above
reader = csv.DictReader(io.StringIO(text))
if text.strip() and not {"TIME_PERIOD", "OBS_VALUE"} <= set(reader.fieldnames or ()):
    raise FxSourceError("ecb: unexpected header")           # parse failure -> Frankfurter
for rec in reader:
    raw = (rec["OBS_VALUE"] or "").strip()
    if raw == "":
        empty_days.append(date.fromisoformat(rec["TIME_PERIOD"]))   # no observation: skipped, never 0
        continue
    value = Decimal(raw)                                    # InvalidOperation -> FxSourceError (whole source fails)
    if not value.is_finite() or value <= 0:
        raise FxSourceError("ecb: unusable value")
    fixings[date.fromisoformat(rec["TIME_PERIOD"])] = value
if not fixings:
    raise FxSourceError("ecb: no observations")             # 200 + 0 bytes lands here
```

### Insert-only write (existing idiom, `services/benchmark.py:475-479` Read this session)
```python
# Source: analytics-service/services/benchmark.py get_benchmark_returns cache write (read this session)
await db_execute(
    lambda: supabase.table("benchmark_prices")
    .upsert(cache_rows, on_conflict="symbol,date", ignore_duplicates=True)
    .execute()
)
```

### TS wrapper
```typescript
// Source: src/lib/analytics-client.ts refreshBenchmark (read this session)
export async function refreshFx() {
  const data = await analyticsRequest(
    "/api/fx-refresh",
    {},
    { budgetKey: "fx-refresh", tenantId: "cron-refresh-fx" },
  );
  return parseResponse(FxRefreshResponseSchema, data, "/api/fx-refresh");
}
```

## State of the Art

| Old | Current | Impact |
|-----|---------|--------|
| STACK.md rules 2-4 (TARGET-calendar-aware alarm) | F-1: plain 4-day age rule, no calendar | No Easter/`dateutil` code; alarm = `rate_for_day(yesterday)`. |
| STACK.md: 30 s per-request ECB timeout | 50 s read / 55 s total (Railway measured 4-40 s) | Chain sized above. |
| STACK.md: "full history 16.8 s, one request" | One full-history request timed out at 90 s from Railway | Per-year windows. |

## Assumptions Log

| # | Claim | Section | Risk if Wrong |
|---|-------|---------|---------------|
| A1 | A Sentry alert rule (or Vercel cron-failure notification) routes events tagged `route: cron.refresh-fx` / a failed Vercel cron to a human channel. The repo contains no in-repo rule for `cron.refresh-benchmark` either (grep: only tests/route), so SC-1 "alert that names FX" is satisfied in code by the distinct tag + `FX_REFRESH_FAILED` + a non-2xx, but delivery config lives in Sentry/Vercel UI. [ASSUMED] | Cron + seam | An FX failure would be captured but nobody paged. Check via Sentry MCP / founder before UAT; not a code task unless the founder wants a rule created. |
| A2 | ECB behaviour at 00:20Z from Railway (cache state, slowness) equals the 01:05-01:10Z measurements in CONTEXT. [ASSUMED] | Timeout chain | Occasional ECB timeout -> Frankfurter fallback; acceptable by design. |
| A3 | The count of 62 empty-`OBS_VALUE` rows (STACK.md) was not re-measured here; this session saw 1 empty row (1999-12-31) in one 1999 window and its absence from Frankfurter. [ASSUMED for the 62] | Backfill | The script prints the real `ecb_empty_days` count; no plan depends on 62. |
| A4 | Frankfurter `providers=ecb` equals the ECB for the whole history (only the ends and 7 recent days are verified; the carry histogram above measures Frankfurter's series). [ASSUMED beyond the checked points] | Measured facts | The backfill's all-rows ECB compare would surface any difference (exit 1). |
| A5 | `DERIVED_FLOOR` becomes 32 and the roster 54. Computed from the file's stated rule and the current 53; the arrival assertion's failure message gives the true count. [ASSUMED] | Touch-list #14 | Read the failure, not this number. |
| A6 | Next free wiring-roster id is `B-17` (this session saw `B-14`, `B-15`, `B-16` rows; B-12/B-13 not inspected). [ASSUMED] | Touch-list #8 | Cosmetic; follow the roster's own numbering. |

## Open Questions (RESOLVED)

1. **RESOLVED: Does anything page a human on `cron.refresh-fx`?** (A1) What we know: Sentry capture + tag + non-2xx exactly as BTC. Unclear: delivery rules. Recommendation: main session checks Sentry alert rules once; if BTC's tag has a rule, mirror it for FX (UI/API action, not repo code). **Resolution (planning, 2026-12-20):** an operator hand-off, not a code task. 290-03's Operator notes carry it: after deploy the main session checks whether a Sentry alert rule or a Vercel cron-failure notification pages a human on the `cron.refresh-fx` tag; no plan claims it as done.
2. **RESOLVED: First-run window length** (`today-14d`) is discretionary. The locked `newest-7d` window has no upper cap: if the job were dark for years the window would grow past what one ECB request can serve in the chain. A cap (e.g. `max(newest-7d, today-365d)`) would change the locked window and could leave a silent history hole, so it is NOT recommended; the 4-day alarm (b) already pages long before that. Raise it with the founder only if desired. **Resolution (planning, 2026-12-20):** 14 days, as CONTEXT "Decided autonomously" records ("fetch a short recent window; history is the script's job"); no founder question and no cap on the locked window. 290-01 implements it as `FX_FIRST_RUN_DAYS = 14`, pinned by its first_run arm.
3. **RESOLVED: Single-fixing disagreement policy** (Pitfall 5): the locked read-back-equality rule means an operator step to delete a row; confirmed acceptable by the locked decision; flag in the runbook only. **Resolution (planning, 2026-12-20):** 290-01 Task 3 records the operator remedy in its SUMMARY (confirm the ECB value, delete that one `(symbol='EUR', date)` row as service_role, let the next run rewrite it).

## Environment Availability

| Dependency | Required By | Available | Version | Fallback |
|------------|------------|-----------|---------|----------|
| python3 | pytest, backfill dry parse | yes | 3.14.3 (image 3.12) | — |
| mypy | CI type gate | yes | 2.0.0 | — |
| node | vitest/tsc | yes | v24.24.0 | — |
| `node_modules` in this worktree | TS tests | **no** | — | `npm ci` (Wave 0) |
| railway CLI | running the backfill (main session) | yes (`/opt/homebrew/bin/railway`) | — | — |
| ECB / Frankfurter egress from this machine | measurement | yes | measured | — |
| ECB egress from Railway | nightly job | yes (CONTEXT, measured 2026-12-20) | slow, 4-40 s | Frankfurter |

## Validation Architecture

`workflow.nyquist_validation` is `true` in `.planning/config.json` [VERIFIED: read this session].

### Test Framework
| Property | Value |
|----------|-------|
| Python | pytest (`asyncio_mode = auto`, `testpaths = tests`), run ONLY from `analytics-service/` (`pytest.ini`) |
| TS | vitest (`npm test` = `vitest run`); needs `npm ci` first |
| Quick run (Python) | `cd analytics-service && python3 -m pytest tests/test_fx_rates.py tests/test_fx_refresh.py tests/test_backfill_eur_fixings.py -q` |
| Guards run | `cd analytics-service && python3 -m pytest tests/test_limiter_route_coverage.py tests/test_raw_5xx_census.py tests/test_unbounded_select_census.py tests/test_benchmark_refresh.py -q` |
| Type gate | `cd analytics-service && mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py` |
| Quick run (TS) | `npx vitest run src/app/api/cron/refresh-fx src/lib/seam-budgets.invariant.test.ts src/lib/seam-constants.pin.test.ts src/lib/seam-retry-registry.test.ts src/lib/resilient-fetch.wiring.test.ts src/lib/seam-log-coverage.test.ts src/lib/seam-ratelimit-posture.invariant.test.ts src/lib/api/limiter-ordering.test.ts src/__tests__/vercel-cron-limits.test.ts src/lib/seam-venue-vocabulary.invariant.test.ts` then `npx tsc --noEmit` |

### Phase Requirements -> Test Map
| Req / SC | Behavior | Test type | Command | File exists? |
|----------|----------|-----------|---------|-------------|
| FX-01 / SC-1 | route 200 only on read-back (a)+(b); every other arm 500 `FX_REFRESH_FAILED`, never 503, no `dependency`, `retryable:false`, detail starts `FX refresh` | unit (TestClient) | `pytest tests/test_fx_refresh.py` | no, Wave 0 |
| SC-1 | deadline 85 s <= seam budget - 10 s; deadline arm 500 + capture | unit | `pytest tests/test_fx_refresh.py -k deadline` | no, Wave 0 |
| SC-1 | cron route: 401/429/503/200/502, Sentry tags `cron.refresh-fx`, one capture, scrubbed log | vitest | `npx vitest run src/app/api/cron/refresh-fx` | no, Wave 0 |
| SC-1 | seam/cron/limiter/vocabulary rosters learn the route | vitest | the TS quick run above | edits to existing |
| SC-1 | Railway reach measured and recorded | measured | CONTEXT "Railway egress" block (cite; re-measure optional) | done |
| SC-2 | backfill: windows, chunked write, all-rows equality, empty-day absence, short write exit 1, Frankfurter-only cannot pass the empty check, dry-run no write | unit | `pytest tests/test_backfill_eur_fixings.py` | no, Wave 0 |
| SC-2 | PROD value-for-value | post-deploy, main session | script's own `compared=… mismatched=0` line | n/a |
| SC-3 | `rate_for_day`: weekend, Good Friday-Easter Monday (age 4), Christmas span, 5-day = missing, nothing at-or-before = missing, later fixing never used, orientation (stored 1.08, EUR 100 -> USD 108) | unit (pure) | `pytest tests/test_fx_rates.py` | no, Wave 0 |
| SC-3 | reader read failure raises `FxFixingsReadError`, never an empty dict; >1000 rows paged | unit | same | no, Wave 0 |
| SC-4 | PROOF-01 | neuter/restore | table below | n/a |

### PROOF-01 neuter targets (RED first, restore from byte backup `cp` + `cmp`, GREEN)
Record per target: the exact edit, command, RED line, GREEN line, in the plan SUMMARY.
| Gate | Neuter (edit) | Must go RED in |
|------|---------------|----------------|
| 4-day limit | `FX_MAX_CARRY_DAYS = 4` -> `5` | the 5-day-missing oracle case (named arm) |
| limit too tight | `FX_MAX_CARRY_DAYS` -> `3` | Good Friday-Easter Monday age-4 case |
| nearest-later / `f <= D` | `d <= day` -> `d <= day + timedelta(days=1)` or pick min later | "later fixing never used" case |
| empty OBS_VALUE skip | skip branch -> `value = Decimal(raw or "0")` | empty-row-absent parse test AND backfill empty-day test |
| non-numeric / non-positive | drop the `value <= 0` guard | whole-source-fails + falls back test |
| orientation | store `1 / value` | orientation + stored-equals-source test |
| read-back mismatch arm | make `verify_stored` always pass (or drop the Decimal compare) | pre-seeded differing row -> 500 test |
| alarm (b) | change the (b) check to always pass | newest-fixing-5-days-old -> 500 test |
| Frankfurter date-as-returned | store under the requested `from`/window date | weekend `from` returning Friday test |
| write failure arm | swallow the upsert exception | `upsert_error` -> 500 test |
| deadline margin | `_FX_REFRESH_DEADLINE_S = 85.0` -> `95.0` | `test_fx_deadline_sits_below_the_typescript_seam_budget` |
| empty body | treat 0 rows as success | empty-200-body falls back to Frankfurter test |
| TS limiter/route | drop `checkLimit` or the capture | cron route test + `seam-ratelimit-posture` + log-coverage |
| backfill compare | skip the all-rows compare | backfill mismatch test exit 1 |

### Sampling Rate
- Per task commit: the matching quick run above. Per wave merge: Python guards + mypy + TS quick run + `npx tsc --noEmit`. Phase gate: full `python3 -m pytest` from `analytics-service/` and `npm test` green before `/gsd-verify-work`.

### Wave 0 Gaps
- [ ] `analytics-service/tests/fx_fakes.py`, `test_fx_rates.py`, `test_fx_refresh.py`, `test_backfill_eur_fixings.py`
- [ ] `src/app/api/cron/refresh-fx/route.test.ts` (copy `refresh-benchmark/route.test.ts`, pinned clock, real-seam case with mocked `fetch` asserting budget key `fx-refresh` and path `/api/fx-refresh`)
- [ ] `npm ci` in the worktree (no `node_modules`)

## Security Domain

`security_enforcement` is not set in config (absent = enabled).

| ASVS | Applies | Control |
|------|---------|---------|
| V2/V3 Authentication/Session | Machine-to-machine only | Vercel `CRON_SECRET` Bearer with `safeCompare` (401, limiter not consulted); Railway `X-Service-Key` middleware on `/api/*` (fails closed). |
| V4 Access Control | Yes | Table is service_role-write-only; `benchmark_prices_read USING (true)` already exposes market data, so EUR rows are public like BTC. The ECB says its reference rates are "for information purposes only" and reuse needs credit (CONTEXT specifics): no product text here, 296 owns display. |
| V5 Input Validation | Yes | Parse external CSV/JSON strictly (header names, `Decimal`, finite and > 0, ISO dates, `base`/`quote` literals); fixed hosts only, no user-supplied URL (no SSRF surface). |
| V6 Cryptography | No | None. |
| V7 Error handling/logging | Yes | Log exception TYPE only (upstream messages can carry URLs); full exception to Sentry (its `before_send` redacts); TS side `scrubSeamError`; script output dates and counts only (public repo, PROD output is pasted into planning notes). |
| Rate limiting | Yes | TS `adminActionLimiter` with fixed identifier; Python route is key-gated and goes in `NO_LIMITER_QUARANTINE` like `benchmark_refresh`. |

| Threat | STRIDE | Mitigation |
|--------|--------|------------|
| Poisoned/garbled upstream value stored | Tampering | Strict parse, finite > 0, whole-source failure, read-back equality, insert-only (no overwrite). |
| Leaked CRON_SECRET replay | Spoofing/DoS | limiter bound + service key behind it. |
| Silent $1 or drop downstream | Repudiation/Integrity | `rate_for_day` returns `None` (named), never a default. |

## Project Constraints (from CLAUDE.md)

- CI mypy strict on analytics-service changes; pytest only from `analytics-service/`; never `importlib.reload` in tests; always `grep -a`.
- PROOF-01: every gate shown RED on a neutered copy, restored from a BYTE backup (`cp` back, `cmp`; never `git checkout/restore/stash`), then GREEN, recorded verbatim.
- Never `supabase db push` (CLI linked to PROD); this phase has no migration anyway.
- PROD writes (the backfill) only after merge + Railway deploy; the phase agent hands the command to main.
- CHANGELOG entry + `VERSION`/`package.json` 4-digit bump in the release commit; never write the CI-skip tokens in any commit message or PR body; no AI-authorship trailers (memory rule); ship branch changes nothing under `.planning`.
- Public repo: no secrets, PROD ids, home paths or account numbers in tracked text.
- Annualization/other money rules are not touched; this phase moves no displayed figure, so the 155.2 freeze does not bind it.
- AGENTS.md: "This is NOT the Next.js you know" — read `node_modules/next/dist/docs/` before writing the route if any Next API differs from `refresh-benchmark/route.ts` (copying that file verbatim minimises the risk).

## Sources

### Primary (HIGH)
- In-repo files read this session: `analytics-service/routers/cron.py` (3170-3395), `services/benchmark.py`, `services/error_contract.py`, `main.py` (508-604), `services/db.py`, `services/price_rule.py`, `scripts/backfill_btc_benchmark.py`, `tests/test_benchmark_refresh.py`, `tests/test_backfill_btc_benchmark.py`, `tests/test_limiter_route_coverage.py`, `tests/test_unbounded_select_census.py`, `src/app/api/cron/refresh-benchmark/route.ts` + `.test.ts`, `src/lib/resilient-fetch.ts`, `analytics-client.ts`, `analytics-schemas.ts`, `seam-*.test.ts`, `vercel.json`, `vercel-cron-limits.test.ts`, `baseline.sql` (`benchmark_prices`), `database.types.ts`.
- Live probes this session (laptop, 2026-12-20): ECB Data Portal csvdata, Frankfurter v2 (`/rates`, `/providers`).
### Secondary (MEDIUM)
- https://frankfurter.dev/docs/ (parameters and providers; response shape not documented there).
- `.planning/research/STACK.md` (FX sources), `.planning/research/PITFALLS.md` P-5, `290-CONTEXT.md` Railway measurements.
### Tertiary (LOW)
- None relied on.

## Metadata

**Confidence breakdown:**
- Standard stack: HIGH (no new package).
- Architecture / touch-list: HIGH (every file read; counts to be confirmed by the arrival assertions' own failures).
- Source behaviour: MEDIUM (ECB variance is real; Railway timing from CONTEXT only).
- Pitfalls: HIGH for repo gates, MEDIUM for source quirks.

**Research date:** 2026-12-20. **Valid until:** about 2027-01-19 for repo shapes (other v1.25 phases edit `cron.py` and the seam rosters, so re-read the roster counts at plan time); 7 days (2026-12-27) for source behaviour.
