# Phase 290: FXRATES — the ECB euro fixing is stored every day by its own job - Context

**Gathered:** 2026-12-20
**Status:** Ready for planning

<domain>
## Phase Boundary

The ECB EUR/USD reference fixing (`EXR.D.USD.EUR.SP00.A`, USD per 1 EUR) is stored every day by a refresh job of its own, its history is backfilled by a script, and one Python reader answers "which rate does calendar day D use, and from which fixing date". Requirement FX-01 only. No consumer reads the rate in this phase: converters, `account_unit` floors, holdings pricing, the incomplete-day marker and every UI belong to Phase 291 (FXCONVERT) and Phase 296 (BOOKVIEW). This phase changes no displayed figure and moves no MT5 number, so the 155.2 freeze does not bind it.

Binding text (quoted, not paraphrased):
- REQUIREMENTS.md P-4: "EUR converts at the ECB reference fixing (`EXR.D.USD.EUR.SP00.A`), carried over weekends and TARGET holidays and stamped with its own fixing date. A day is incomplete only when no fixing is younger than about 4 days, or the fetch failed. Never a $1 fallback, never a silent drop."
- Founder ruling F-1 (`research/v1.25-CODEBASE-RESEARCH.md`): "... Frankfurter pinned to providers=ecb is the fallback reader."
- ROADMAP Phase 290 goal and its four success criteria (SC-1 own job + FX-named alert + Railway reach measured first; SC-2 backfill matches ECB value for value, an empty observation stored as absent never 0; SC-3 reader returns latest fixing at or before D with its date, tests for weekend, TARGET holiday, over-limit gap, orientation; SC-4 PROOF-01).

</domain>

<decisions>
## Implementation Decisions

### Storage
- Store fixings as `benchmark_prices` rows with `symbol = 'EUR'`, `date` = the ECB fixing date (TIME_PERIOD), `close_price` = OBS_VALUE (USD per 1 EUR, never inverted). Only real fixings are stored; no carried rows are written. No migration. — **Reversibility:** costly — once PROD holds EUR rows and 291/296 read them, moving to a dedicated table needs a migration under V-3 and a re-point of every reader. Rationale: STACK.md recommends it and the ROADMAP allows it; the table is already service_role-write-only with RLS (`20260406065011_security_hardening.sql`), its PK `(date, symbol)` makes the row date the fixing-date stamp so no new column is needed, and the reader census (below) shows every existing reader filters `symbol = 'BTC'`. PITFALLS.md's "own FX table with its own freshness alert" conflicts; it is set aside because the separate alert is delivered by the separate job (below), and a table adds a migration for no correctness gain. Flag for later: if an auditor ever needs stored carried rows with provenance, that is the trigger for a dedicated table.
- Writes are insert-only (upsert `on_conflict="symbol,date"`, `ignore_duplicates=True`), like the BTC cache. ⛔ **CORRECTED 2026-12-20 (review round 1, SFH M-3 / REVIEW WR-01; phase orchestrator, reversible technical choice):** EUR writes OVERWRITE (`ignore_duplicates=False`): the stored row always equals what the source (the ECB, or Frankfurter serving ECB values) publishes now. Insert-only made an ECB revision page for about 7 nights and then go silent with the wrong value kept. BTC writes are unchanged. The sentence before this note is kept as lineage. ⛔ **CORRECTED AGAIN 2026-12-20 (review round 2, R2-WR-01 / M-R2-1):** only an ECB answer overwrites (and a changed stored value is logged and sent to Sentry as a warning); a Frankfurter answer stays insert-only, so a Frankfurter value that disagrees with a stored row is a named 500 read_back_mismatch. The round-1 note above is kept as lineage. An ECB row whose `OBS_VALUE` is empty is no observation: it is skipped (absent), never written as 0, and never a parse error that drops the batch. A non-numeric or non-positive value is a fetch failure, not a row.

### Read rule (the one rule 291 will use)
- The rate for calendar day D is the newest stored fixing `f` with `f <= D` and `D - f <= 4` calendar days, returned together with `f` (its fixing date). If no such fixing exists, D has no rate: a named missing result (e.g. `fx_rate_missing`), never $1, never the nearest later fixing, never a silent drop. A failed read of the stored rows raises a named error; it never returns an empty series that looks like "no fixings". — **Reversibility:** costly — 291's converter and the 296 toggle will be built on this contract. Rationale: this is P-4 / F-1 verbatim, with "about 4 days" pinned to exactly 4: the longest legitimate gap is the Thursday before Good Friday through Easter Monday (Thu fixing, Mon is D - f = 4); Christmas (24 Dec fixing through 27 Dec) and New Year (31 Dec through 3 Jan) are 3. A 5-day-old fixing is over the limit.
- ⛔ STACK.md's "FX price rule" rules 2-4 (carry only across Saturdays, Sundays and the six TARGET closing days; a missed Tuesday fetch is immediately missing; a TARGET-calendar-aware alarm) and its "needs a founder ruling" note are SUPERSEDED by F-1, which was collected after that research. No TARGET-calendar code is built. Cheap to revisit because only real fixings are stored and the carry lives only in the reader.
- The carry lives ONLY in the reader (P-4 and the 291 goal: "any carry lives only in the rate read, never in the converter").
- Python only in this phase. The TypeScript twin of the reader is built when a TypeScript consumer exists (296 toggle), against the same oracle cases.

### Refresh job and alarm
- A new service route of its own (e.g. `POST /api/fx-refresh`, under `/api` so the `X-Service-Key` middleware guards it), a new Vercel cron route (e.g. `/api/cron/refresh-fx`) on its own `vercel.json` schedule after the fixing is published and before the 00:40Z derive (e.g. `20 0 * * *`), through the ONE analytics seam (`analytics-client` caller, its own `SEAM_BUDGETS` / route-budget rows). It is never inside `/api/cron/refresh-benchmark` or `POST /api/benchmark-refresh`. — **Reversibility:** costly — a URL and a cron schedule are contracts (Vercel cron config, seam budget invariants). Rationale: SC-1 and STACK: a FX failure must page as FX, and the BTC handler's 80 s deadline and "BTC stale" 500 must not carry a second meaning.
- Fetch window: from `newest stored EUR fixing - 7 days`; when no EUR row exists, a short recent window (the backfill script, not the job, writes history).
- Source order: ECB Data Portal `csvdata`, `detail=dataonly`, parsed by header name; on any ECB failure (timeout, non-2xx, parse failure) Frankfurter v2 `/v2/rates?base=EUR&quotes=USD&from=…&providers=ecb`, storing each row under the `date` Frankfurter returns (never the requested date). Which source answered is logged.
- The job answers 2xx ONLY when, read back from the table: (a) every fixing the source returned is stored with that value, and (b) the newest stored EUR fixing is young enough that the read rule gives yesterday (UTC) a rate (`yesterday - newest <= 4`). Every other outcome is a non-2xx that names FX: both sources failed, a write failed, a read-back mismatch, or the newest fixing over the limit. Service error code of its own (e.g. `FX_REFRESH_FAILED`, through `service_error`, never a raw 5xx); the Vercel route captures to Sentry with an FX route tag and answers non-2xx, mirroring `refresh-benchmark`'s single failure arm.
- Timeouts are sized from the Railway measurement below, not from STACK's 30 s: ECB uncached requests took 4-40 s and one exceeded 30 s, so the ECB per-request timeout must exceed about 45 s, Frankfurter's can be short, and the chain service deadline < seam `timeoutMs` < route `maxDuration` must hold (the planner picks the numbers and pins them with the existing invariant tests).

### Backfill
- A script (`analytics-service/scripts/backfill_eur_fixings.py` or similar, modelled on `scripts/backfill_btc_benchmark.py`: `--dry-run`, before/after counts, dates and counts only in output, exit 1 on a failed or short write). Never a migration seed (PITFALLS; `lint-migration-data-dependence`).
- It writes the full ECB series from its start (1999-01-04, about 7.2k rows). It must not depend on one full-history ECB request, which timed out at 90 s from Railway: fetch in windows (e.g. per year) or with a long timeout, Frankfurter as fallback per window.
- It verifies after writing that sampled stored days equal the ECB values exactly (SC-2), and that a day the ECB answers with an empty value is absent.
- ⛔ Running it against PROD is a PROD write and happens only AFTER the ship merges and Railway deploys it. The phase agent does not run it: it hands the exact command to the main session. SC-2's PROD value-for-value check is therefore a post-deploy verification item, never a claim in a plan SUMMARY.

### Founder rulings (2026-12-20, AskUserQuestion, relayed by the coordinator; verbatim)
- "ECB revisions overwrite (Recommended)": the write rule recorded in the two CORRECTED notes under Storage stands. Only an ECB answer overwrites a stored EUR fixing, with a log and Sentry warning when a value changes. A Frankfurter answer stays insert-only.
- "Add an FX alert (Recommended)": after #1542 merges, the main session adds a Sentry issue alert matching the FX refresh failures (tag `route:cron.refresh-fx` on the Vercel cron's capture). This closes the SC-1 "pages a human" item once the alert exists. Done 2026-12-20: Sentry issue alert rule `1636713` "FX refresh failed (290)" (Next.js project, tag `route = cron.refresh-fx`, emails issue owners then active members, 60 min).

### Decided autonomously
- [Read rule] Q: "Where does the reader live?" → Selected: "A new module `analytics-service/services/fx_rates.py` (DB-only paged reader like `read_btc_closes`, plus a pure day-rule function the tests drive directly)" — internal module, no callers yet.
- [Read rule] Q: "Reader return shape" → Selected: "per day a (rate, fixing_date) pair or a named missing marker; a dense range helper for 291" — no consumer yet, shape can change freely before 291.
- [Refresh] Q: "Alarm rule without a TARGET calendar" → Selected: "source failure, write/read-back mismatch, or newest fixing over the 4-day limit for yesterday" — alarm logic only, no stored data depends on it.
- [Refresh] Q: "Empty EUR table on first run" → Selected: "fetch a short recent window; history is the script's job" — behaviour of one branch, cheap to change.
- [Backfill] Q: "How far back" → Selected: "full ECB series from 1999-01-04" — rows are deletable by service_role and cost about 7k rows; covers any MT5 or CSV history.
- [Tests] Q: "Test approach" → Selected: "pytest from analytics-service/ with a fake supabase builder and fixed fixture CSV/JSON (no network); oracle cases: weekend, Good Friday-Easter Monday (D - f = 4 carried), 5-day gap (missing), empty OBS_VALUE absent, orientation 1.08 means EUR 1 = USD 1.08; TS seam/cron tests mirror the refresh-benchmark tests" — tests only.

### Claude's Discretion
- Exact route paths, cron minute, budget numbers, module and function names, within the constraints above.

</decisions>

<code_context>
## Existing Code Insights

### Reusable Assets
- `analytics-service/services/benchmark.py`: `read_btc_closes` (DB-only paged reader, named read error), `_fetch_from_binance` (httpx client, timeout pattern), the insert-only upsert, `_utc_today` pinnable clock.
- `analytics-service/routers/cron.py`: `benchmark_refresh` / `_benchmark_refresh_once` / `_stored_through` — deadline wrapper, per-arm `service_error(500, …)`, table read-back as the proof of a 200. Copy the shape, not the handler.
- `analytics-service/scripts/backfill_btc_benchmark.py`: script shape and its run instructions (`railway ssh "cd /app && python -m scripts.…"`).
- `src/app/api/cron/refresh-benchmark/route.ts`: CRON_SECRET gate, `adminActionLimiter`, one failure arm with `captureToSentry`, non-2xx on every failure, `maxDuration` asserted against the seam budgets.
- `src/lib/analytics-client.ts` (`refreshBenchmark`), `src/lib/resilient-fetch.ts` (`"benchmark-refresh"` budget key, `SEAM_BUDGETS`, route budgets), `vercel.json` crons.

### Established Patterns
- Every failure pages as a non-2xx; a 200 rests on a table read-back, never on the fetcher's return.
- Error envelope through `service_error`; `tests/test_raw_5xx_census.py` forbids raw 5xx. Check the error-code registry the contract validates against.
- Seam invariant tests: seam budget vs route `maxDuration`, `seam-log-coverage` (scrubbed console logging per seam route), and any test that enumerates `vercel.json` crons or seam keys must be updated, not bypassed.
- CI mypy strict on analytics-service changes; pytest only from `analytics-service/`.

### Integration Points
- Reader census for `benchmark_prices` (2026-12-20, every non-test reference, uncapped): every reader filters by symbol — `services/benchmark.py` (`.eq("symbol", symbol)` / `"BTC"`), `routers/cron.py::_stored_through` (`symbol` arg), `scripts/backfill_btc_benchmark.py` (three queries, `.eq("symbol", _SYMBOL)`), `src/lib/factsheet/benchmark-source.ts` and `benchmark-read.ts` (`.eq("symbol", …)`), `docs/runbooks/mt5-parity/capture-btc.sql` (`b.symbol = 'BTC'`), `api/benchmark/btc/prices` (via the BTC reader). No SQL function in `supabase/schema/baseline.sql` reads the table; no `supabase/tests` or workflow reference. `scripts/check-gdpr-export-coverage.ts` classes it "system". So `symbol='EUR'` rows change no existing figure.
- PROD state (Supabase MCP, marker query first, 2026-12-20): `benchmark_prices` holds only `BTC`, 1335 rows, 2023-04-25..2026-12-19. No `EUR` rows.

### Railway egress to the ECB host (SC-1, measured 2026-12-20 from inside the running `quantalyze-analytics` PROD container via `railway ssh`, read-only GETs, httpx)
- 01:05:28Z: ECB `EXR/D.USD.EUR.SP00.A?startPeriod=2026-12-10` → **ReadTimeout at 30 s**; Frankfurter `providers=ecb` same range → 200 in 0.402 s, 7 rows, 2026-12-18 = 1.0704.
- 01:07:16Z (60 s read timeout): DNS `data-api.ecb.europa.eu` resolves; ECB same URL → 200 in **16.959 s** (474 bytes); repeat of the identical URL → 200 in 0.042 s (server-side cache); `www.ecb.europa.eu/stats/eurofxref/eurofxref-hist-90d.xml` → 200 in 0.073 s.
- 01:10:30Z (90 s read timeout, distinct uncached `startPeriod`s): 2026-11-03 → 200 in 18.43 s (34 rows); 2026-10-07 → 200 in 12.925 s (53 rows); 2026-12-01 → 200 in **39.837 s** (14 rows); **1999-01-01 → ReadTimeout at 90.124 s**; 2026-12-08 → 200 in 4.208 s. Frankfurter from 2026-11-03 → 200 in 0.134 s (34 rows); Frankfurter from 1999-01-01 → 200 in 6.54 s, 7161 rows, 1999-01-04 = 1.1789 .. 2026-12-18 = 1.0704.
- Every ECB answer's newest row was 2026-12-18 = 1.0704, equal to Frankfurter's. Conclusion: Railway reaches the ECB host, but uncached Data Portal queries are slow (4-40 s) and sometimes exceed 30 s; Frankfurter is fast. Laptop comparison the same hour: ECB 12.8 s. The fallback is load-bearing, not decorative.

</code_context>

<specifics>
## Specific Ideas

- Orientation pin: `close_price` 1.08 means EUR 1 = USD 1.08 (an EUR amount × rate = USD); one inversion makes EUR 100k read as USD 92.6k.
- STACK.md measured 62 historical ECB rows with an empty `OBS_VALUE`; the backfill test and the PROD check must show they are absent, not 0.
- Frankfurter answers a weekend request with Friday's rate and Friday's date: always store under the returned `date`.
- ECB says the reference rates are "for information purposes only" and reuse needs credit (STACK sources); no product text is added here, 296 owns display.

</specifics>

<deferred>
## Deferred Ideas

- TypeScript reader twin and the EUR display toggle: Phase 296.
- Any consumer (MT5 EUR conversion, EUR fiat / EURC / EURI pricing, incomplete-day marker): Phase 291.
- Other ECB currencies (`EXR.D.{CCY}.EUR.SP00.A` crosses): not needed by P-14 (only BTC and EUR are named).
- A dedicated `fx_rates` table with stored carried rows: only if an audit need appears.

</deferred>
