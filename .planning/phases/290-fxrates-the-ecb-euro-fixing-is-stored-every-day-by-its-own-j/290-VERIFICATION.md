---
phase: 290-fxrates-the-ecb-euro-fixing-is-stored-every-day-by-its-own-j
verified: 2026-12-20T09:30:00Z
status: passed
score: 4/4 must-haves verified; all three human items read on PROD (backfill 2026-12-20, alert rule 2026-12-20, first scheduled run 2026-12-21)
verified_at_sha: c4b74f1c89f960445b8dc38b2b8e10861db7f835
drift_subjects:
  - analytics-service/services/fx_rates.py
  - analytics-service/routers/cron.py
  - analytics-service/scripts/backfill_eur_fixings.py
  - analytics-service/tests/fx_fakes.py
  - analytics-service/tests/test_fx_rates.py
  - analytics-service/tests/test_fx_refresh.py
  - analytics-service/tests/test_fx_sources.py
  - analytics-service/tests/test_fx_refresh_seam_margin.py
  - analytics-service/tests/test_backfill_eur_fixings.py
  - src/app/api/cron/refresh-fx/route.ts
  - src/lib/analytics-client.ts
  - src/lib/resilient-fetch.ts
  - vercel.json
behavior_unverified: 0
overrides_applied: 0
re_verification: false
gaps: []
human_verification:
  - test: "First scheduled PROD cron run: after deploy, check Vercel for the 00:20Z run of /api/cron/refresh-fx and Sentry for no cron.refresh-fx event; check PROD benchmark_prices holds EUR rows through the latest fixing."
    expected: "200 {ok:true, through, points}; `through` is the newest ECB fixing (1 to 4 days old on a weekend or holiday run); BTC rows unchanged."
    why_human: "Not deployed yet, so no scheduled run has happened. Railway deploys only after main CI is green; the live end-to-end chain (Vercel cron, seam, Railway, ECB or Frankfurter, Supabase) has never run in PROD."
    result: "PASSED 2026-12-21: Railway answered POST /api/fx-refresh 200 at 00:21Z (about 35 s), service log `fx_rates: refresh ok source=ecb fixings=6 through=2026-12-18`, PROD EUR max(date) 2026-12-18, no FX error event in Sentry. See Post-ship readings (2026-12-21)."
---

# Phase 290: FXRATES Verification Report

**Phase Goal:** The ECB EUR/USD reference fixing (`EXR.D.USD.EUR.SP00.A`) is stored every day by its own refresh job, with its history backfilled, following P-4. Own job apart from the BTC close refresh, history from a script never a migration, a day's rate is the latest fixing at or before it (carried over weekends and TARGET holidays, stamped with its fixing date), incomplete only when no fixing is younger than about 4 days or the fetch failed, never a $1 fallback, Frankfurter `providers=ecb` as fallback reader, Railway reach measured first, moves no figure.
**Verified:** 2026-12-20T09:30:00Z, moved to `passed` on 2026-12-21 after the first scheduled PROD run was read (the initial verdict was issued at `da2cc5e1c`; source identical at `e376f367f` and `da2cc5e1c`; the one commit between them adds only `290-SECURITY.md`)
**Status:** passed (was human_needed until the first scheduled PROD run on 2026-12-21)
**Re-verification:** No, initial verification

All code, wiring and offline proofs hold. Nothing FAILED. Three items need a human or a post-deploy step and are listed under Human Verification; SC-2's PROD half and the SC-1 external paging are not counted as verified.

## Goal Achievement

### Observable Truths (ROADMAP success criteria, the contract)

| # | Truth | Status | Evidence |
|---|-------|--------|----------|
| SC-1 | A daily job of its own stores each new ECB fixing with its fixing date; a failed refresh raises an alert that names FX, separate from the BTC refresh; Railway reach measured and recorded first | VERIFIED (in-repo); external paging UNCERTAIN, see human item 2 | `vercel.json` adds `/api/cron/refresh-fx` at `20 0 * * *` beside the untouched BTC `5 0 * * *`. `src/app/api/cron/refresh-fx/route.ts` is its own file, shares no code with `refresh-benchmark` (that route and `services/benchmark.py` are untouched in the diff). Single catch arm: scrubbed console line, awaited `captureToSentry` tags `{route: "cron.refresh-fx", stage: "refresh"}`, static 502; limiter-misconfigured 503 captured with stage `limiter`. Service `POST /api/fx-refresh` (`routers/cron.py::fx_refresh`) answers 500 `FX_REFRESH_FAILED` on every failure arm (never 503) and captures to Sentry. Fixings stored under `date` = the fixing date. Railway reach: measured 2026-12-20 from the PROD container, recorded in `290-CONTEXT.md` (ECB 4-40 s, ReadTimeout at 30 s and 90 s for full history; Frankfurter 0.1-6.5 s) and restated in `290-01-SUMMARY.md`; timeouts sized from it (ECB 55 s, Frankfurter 10 s, service deadline 85 s, seam 100 s, route maxDuration 120 s), pinned by `test_fx_refresh.py` chain sizing and `test_fx_refresh_seam_margin.py` (reads `resilient-fetch.ts` by symbol). I could not re-measure Railway; it is a recorded, dated measurement. |
| SC-2 | Backfilled history matches the ECB series value for value on sampled days; an ECB row with no observation is stored absent, never 0 | VERIFIED (offline half 2026-12-20 at verification; PROD half 2026-12-20 post-ship, see Post-ship readings) | `scripts/backfill_eur_fixings.py`: per-year windows from 1999, ECB (2 attempts) then Frankfurter per window, same parser and `write_eur_fixings` as the job, compares EVERY fetched fixing as Decimal to the stored value (stronger than sampling), exits 1 on mismatch, short write, extra stored row, ECB-empty day with a stored row, unanswered window, or a Frankfurter-only window (`NOT PROVEN`). `parse_ecb_csv` puts an empty `OBS_VALUE` into `empty_days`, never into `fixings`. Verifier fed a LIVE ECB answer (1999-12-20..2000-01-10, fetched read-only) through the parser: 15 fixings, `{1999-12-31}` reported empty, no row for it, and `rate_for_day(1999-12-31)` carries 1999-12-30 = 1.0046. The script has not been run against PROD (no EUR rows there per CONTEXT); no SUMMARY claims it did. No migration seed: `git diff` shows no `supabase/` path. |
| SC-3 | The rate for a day is the latest fixing at or before it, with its date; tests cover weekend, TARGET holiday, gap over the limit (named incomplete, never carried), orientation (USD per 1 EUR) | VERIFIED | `fx_rates.rate_for_day` (bisect, `FX_MAX_CARRY_DAYS = 4`, returns `FxRate(rate, fixing_date)` or `None`), `rates_for_days`, `read_eur_rates` (reads from first_day minus 4 days, dense, raises `FxFixingsReadError` on failed read or corrupt row, `{}` is distinct from failure). `test_fx_rates.py` oracle on real calendars: 2026-12-19/20 carry Friday 12-18; Good Friday 2026-04-03 to Easter Monday 04-06 carry Thursday 04-02 (ages 1-4); 2025-12-25..28 carry 12-24; 5-day gap and before-first-fixing are `None`; orientation 1.0704 reads back 1.0704, never 1/1.0704. `FX_RATE_MISSING = "fx_rate_missing"`. No `1.0` fallback anywhere in the module (grep and the neuter below). |
| SC-4 | PROOF-01 (V-2): each gate RED on pre-fix code or a neutered copy with its named arm, restored by `cp` + `cmp`, GREEN; records verbatim in the plan SUMMARY | VERIFIED | SUMMARYs carry the records verbatim: 01 (T1-A..T3-L plus corrected records), 02 (T1-A, T2-A..N), 03 (T1-A..D, T2-A..I plus G2), 04 (T1-A/B, T2-A..K), each with the edit, command, RED line with the failing arm, `cp`/`cmp` restore and GREEN line. I independently reproduced six neuters on a byte copy of `analytics-service/` in the scratchpad (nothing in the repo was modified), see Behavioral Spot-Checks. |

**Score:** 4/4 after the post-ship readings below (the original reading was 3/4, with SC-2's PROD half and SC-1's external paging as human items; `behavior_unverified: 0`). One post-deploy item stays open: the first scheduled PROD cron run.

### Required Artifacts

| Artifact | Expected | Status | Details |
|----------|----------|--------|---------|
| `analytics-service/services/fx_rates.py` (611 lines) | fetch, parse, store, read back, day rule, consumer reader | VERIFIED | Substantive and wired: imported by `routers/cron.py` and the backfill script; data flows from ECB/Frankfurter to `benchmark_prices` (`symbol='EUR'`) and back through `paginated_select`. mypy strict: `Success: no issues found` on it and the script. |
| `analytics-service/routers/cron.py::fx_refresh` | `POST /api/fx-refresh`, 85 s deadline, FX_REFRESH_FAILED | VERIFIED | `asyncio.wait_for(refresh_eur_fixings(today), 85)`; `FxRefreshError`, `TimeoutError`, and `Exception` arms all `service_error(500, "FX_REFRESH_FAILED")` plus `capture_exception`; `today` read once. Under `/api` so the service-key middleware guards it. |
| `analytics-service/scripts/backfill_eur_fixings.py` | history script | VERIFIED | `--dry-run` returns before any fetch or write; dates and counts only. |
| `src/app/api/cron/refresh-fx/route.ts` + test | FX cron | VERIFIED | 29 vitest tests pass. |
| `src/lib/analytics-client.ts::refreshFx`, `analytics-schemas.ts::FxRefreshResponseSchema`, `resilient-fetch.ts` (`fx-refresh` budget 100 000 ms, route budget 120 s), `seam-retry-registry.ts`, `wizardErrors.ts`, `vercel.json` | seam wiring and rosters | VERIFIED | Every roster test passes (446 tests across 9 seam/cron/limiter files). `MAX_CRONS_ALLOWED` pin updated and exactly reached. |
| `analytics-service/docs/STATUS_CONTRACT.md` S-33 | site map row | VERIFIED | Row present (cosmetic: the row says "nine failure arms" in one place and "eight arms" in the tail note; INFO, not a gap). |

### Key Link Verification

| From | To | Via | Status | Details |
|------|----|-----|--------|---------|
| `routers/cron.py::fx_refresh` | `fx_rates.refresh_eur_fixings` | `asyncio.wait_for` | WIRED | Direct call, `FxRefreshError` mapped to the envelope |
| `refresh-fx/route.ts` | service `/api/fx-refresh` | `refreshFx` -> `analyticsRequest(budgetKey "fx-refresh")` | WIRED | Through the one seam; response parsed with `FxRefreshResponseSchema` |
| `fx_rates.write_eur_fixings` | `benchmark_prices` | upsert `on_conflict="symbol,date"`, `ignore_duplicates = not overwrite` | WIRED | ECB overwrites, Frankfurter insert-only (CONTEXT's two CORRECTED notes honoured; see neuter N4) |
| `read_eur_rates` | `rate_for_day` | `rates_for_days` | WIRED | One rule, two callers (the nightly alarm uses the same function for yesterday) |
| backfill script | `fx_rates` | `fetch_ecb_fixings`, `fetch_frankfurter_fixings`, `write_eur_fixings`, `read_stored_eur_rows` | WIRED | Same parser and writer as the job |
| `vercel.json` | `/api/cron/refresh-fx` | cron `20 0 * * *` | WIRED | After the 00:05Z BTC refresh, before the 00:40Z derive |

### Data-Flow Trace (Level 4)

| Artifact | Data | Source | Real data | Status |
|----------|------|--------|-----------|--------|
| 200 body of `/api/fx-refresh` | `through`, `points` | `max(stored)` read back from `benchmark_prices` after the write, not the fetcher's return | Yes | FLOWING |
| `read_eur_rates` | fixings | `paginated_select` on `benchmark_prices` `symbol='EUR'` | Yes (no consumer in this phase by design: 291/296) | FLOWING |

### Behavioral Spot-Checks

| Behavior | Command | Result | Status |
|----------|---------|--------|--------|
| FX Python suite | `python3 -m pytest tests/test_fx_rates.py tests/test_fx_refresh.py tests/test_fx_sources.py tests/test_fx_refresh_seam_margin.py tests/test_backfill_eur_fixings.py -q -p no:cacheprovider` (from `analytics-service/`) | `105 passed, 16 warnings in 7.01s` | PASS |
| FX route test | `npx vitest run src/app/api/cron/refresh-fx` | `1 file, 29 tests passed` | PASS |
| Seam, limiter, cron, vocabulary rosters | `npx vitest run` on 9 roster files | `446 passed` | PASS |
| Limiter coverage and raw-5xx census | `pytest tests/test_limiter_route_coverage.py tests/test_raw_5xx_census.py` | `23 passed` | PASS |
| mypy strict | `python3 -m mypy services/fx_rates.py scripts/backfill_eur_fixings.py` | `no issues found in 2 source files` | PASS |
| Live ECB parse | fetched ECB csvdata 1999-12-20..2000-01-10 (200 in 7 s), fed to `parse_ecb_csv` | 15 fixings, empty day `1999-12-31` reported absent, carry gives 1999-12-30 | PASS |
| Live Frankfurter shape | `GET api.frankfurter.dev/v2/rates?base=EUR&quotes=USD&from=2026-12-14&providers=ecb` | bare array of `{date, base, quote, rate}`, 2026-12-18 = 1.0704 (matches CONTEXT) | PASS |
| PROOF-01 independent neuters (scratch byte copy, 4 FX test files, baseline 103 passed) | N1 carry limit 4 to 5 | RED: `test_a_gap_over_four_days_is_missing_never_carried`, `test_newest_fixing_over_the_limit_pages_and_the_easter_control_passes` and 3 more | PASS (bites) |
| | N2 empty observation stored as 0 | RED: `test_ecb_empty_observation` and the backfill empty-day arms | PASS (bites) |
| | N3 rate inverted on read | RED: `test_the_rate_is_usd_per_one_eur_exactly_as_stored` and 2 more | PASS (bites) |
| | N4 ECB never overwrites | RED: `test_tracer_easter_2026_stores_the_ecb_fixings_and_answers_from_the_table`, `test_read_back_failed_is_told_apart...` | PASS (bites) |
| | N5 read-back mismatch check off | RED: `test_a_write_the_table_did_not_keep_is_never_a_200`, `test_a_frankfurter_night_never_replaces_a_stored_ecb_value`, `test_a_differing_row_the_table_did_not_overwrite_pages_and_keeps_its_value` | PASS (bites) |
| | N6 `rate_for_day` returns `FxRate(1.0, day)` for missing | RED: `test_a_gap_over_four_days_is_missing_never_carried`, `test_a_missing_day_is_none_and_never_a_rate_of_one` and 2 more | PASS (bites) |

Each neuter was applied to a copy under the scratchpad and restored with `cp` and `cmp`; the repo tree is unmodified. The TypeScript route's own neuters were not re-run by me (they would need an in-place edit); I rely on the SUMMARY 03 records plus the 29 + 446 green tests.

### Probe Execution

Step 7c: SKIPPED. The phase declares no `probe-*.sh`; none exists under `scripts/*/tests/` for this phase.

### Requirements Coverage

| Requirement | Source Plan | Description | Status | Evidence |
|-------------|-------------|-------------|--------|----------|
| FX-01 | 290-01, 290-02, 290-03, 290-04 (all four declare `requirements: [FX-01]`) | The ECB EUR/USD fixing is stored daily by its own refresh job, with history backfilled, following P-4 | SATISFIED in code; PROD backfill and first PROD cron run pending | See SC-1..SC-4. `REQUIREMENTS.md` still shows FX-01 as Pending (line 85, table line 215); that is a bookkeeping edit for the orchestrator after the human items clear. No orphaned requirement: only FX-01 maps to Phase 290. |

P-4 and V-2 (cited in the goal) are honoured: no `$1` fallback, no silent drop (corrupt stored row raises, `stored_row_unusable` fails the nightly job), carry only in the reader, fixing date returned.

### Anti-Patterns Found

None. No `TBD`/`FIXME`/`XXX` in the phase's source files. No migration, no seed. The review chain is clean: round 3 code review `status: clean` (0 findings) and SFH round 3 has 0 MEDIUM+ (2 LOW, recorded and not routed); `290-SECURITY.md` says SECURED, threats_open 0 (read as claims, not relied on: the code paths were read directly). The two CORRECTED notes in `290-CONTEXT.md` (only an ECB answer overwrites; Frankfurter is insert-only) match `refresh_eur_fixings` (`overwrite = fetched.source == "ecb"`), `write_eur_fixings`, and the backfill's two write calls.

Notes at INFO level (not blockers): the backfill's ECB overwrite leaves no changed-row trace (SFH L-R3-1); `_trace_ecb_overwrite` warns slightly before the write (L-R3-2); STATUS_CONTRACT S-33 says nine arms in one sentence and eight in another. A 1 or 2 January backfill run may see an empty current-year window and exit 1 (documented in the script header).

### Deferred Items

None. The TypeScript reader twin, the converters and every UI are Phase 291/296 by the phase's own boundary, not gaps.

### Human Verification Required

1. ~~**SC-2 PROD backfill and sampled-day match**~~ DONE 2026-12-20, see Post-ship readings. (post-merge, post-Railway-deploy, a PROD write handed to the main session). Test: run the script, `--dry-run` first, then for real; sample PROD days against the ECB. Expected: exit 0, `mismatched=0 missing=0 stored_on_empty_days=0`, no `NOT PROVEN`, 1999-12-31 has no EUR row. Why human: not yet run against PROD.
2. ~~**SC-1 alert actually pages a human.**~~ DONE 2026-12-20: Sentry rule 1636713, see Post-ship readings. Test: confirm a Sentry alert rule or Vercel notification exists for `cron.refresh-fx` / `FX_REFRESH_FAILED`. Expected: a failed refresh notifies a channel the founder reads, named FX. Why human: external configuration, unreadable from the repo.
3. ~~**First scheduled PROD cron run.**~~ DONE 2026-12-21, see Post-ship readings (2026-12-21). Test: after deploy, check the 00:20Z Vercel run and PROD EUR rows. Expected: 200 and rows through the latest fixing, BTC unchanged. Why human: not deployed, never run live end to end.

## Post-ship readings (2026-12-20)

Recorded by the Phase 290 agent for the records PR, after #1542 merged as `78b99a19d`. The main session's readings are quoted from its message; the agent's own MCP and ECB reads are marked as such.

- **Deploy.** Main CI on the merge was red on runner infrastructure (docker networking) and went green on a failed-job rerun. Railway skipped the deploy; the main session redeployed `78b99a19d` through the Railway MCP, and `/health` reports `git_sha` `78b99a19d` (main session).
- **SC-2 PROD half: VERIFIED.** The main session ran the backfill on PROD via `railway ssh`. The dry run planned `windows=28` (1999–2026). The real run exited 0 with these final lines, verbatim:
  - `after: oldest=1999-01-04 newest=2026-12-18 rows=7161`
  - `compared=7161 mismatched=0 missing=0 ecb_empty_days=62 stored_on_empty_days=0`
  - `ok: 7161 fixings stored and equal to the ECB; 62 ECB empty day(s) absent.`
  - Every window came from `source=ecb`; no `NOT PROVEN`.
  - Agent's own PROD read (Supabase MCP, marker query first, which named PRODUCTION): 7161 EUR rows, 1999-01-04..2026-12-18; 1999-01-04 = 1.1789, 2026-12-18 = 1.0704, 2008-07-15 = 1.599; 0 rows on 1999-12-31; 0 rows outside 0.5..2.5; 0 weekend rows; BTC rows 1335 (unchanged).
  - Agent's independent sample against the ECB Data Portal (read-only, laptop): 2015-03-13 = 1.0572, 2015-03-16 = 1.0557, 2015-03-17 = 1.0635, 2020-03-18 = 1.0934, 2020-03-19 = 1.0801, 2020-03-20 = 1.0707. PROD holds exactly these six values, and no row for the weekend 2015-03-14/15.
- **SC-1 alert: RESOLVED by founder ruling "Add an FX alert (Recommended)".** The main session created Sentry issue alert rule `1636713` "FX refresh failed (290)" on the Next.js project. It filters on tag `route = cron.refresh-fx` and emails the issue owners, falling through to active members, at a 60-minute frequency. It has not fired yet: no FX failure has happened.
- **Still open: the first scheduled PROD cron run** (00:20Z on 2026-12-21). The check after that time: a Vercel 200 for `/api/cron/refresh-fx`, no `cron.refresh-fx` event in Sentry, and PROD EUR rows still at 2026-12-18 or later. The 2026-12-21 run reads Saturday's and Sunday's carry, so 2026-12-18 is still the expected newest fixing. Only then does this report move to `passed`.

## Post-ship readings (2026-12-21)

Recorded at the phase close. All three readings were measured by the main session and are quoted from its message; this report did not re-measure them.

- **SC-2 PROD backfill (restated for the close).** Run on 2026-12-20 on the Railway worker as `python -m scripts.backfill_eur_fixings`, exit 0: `rows=7161`, range 1999-01-04..2026-12-18, `compared=7161 mismatched=0 missing=0 ecb_empty_days=62 stored_on_empty_days=0`. The 2026-12-20 section above carries the verbatim lines and the independent samples.
- **SC-1 alert: rule in place, delivery unexercised.** Sentry issue alert rule `1636713` "FX refresh failed (290)", created 2026-12-20, matches tag `route` = `cron.refresh-fx` and emails the issue owners, falling back to active members, at frequency 60. No FX error event has fired, so no email has ever been sent by it. This records that the rule exists and matches the route's tag. It does NOT record proven delivery to a person.
- **First live scheduled run: PASSED.** On 2026-12-21 the Railway HTTP log shows `POST /api/fx-refresh` answered 200 at 00:21Z, taking about 35 s, inside the 85 s service deadline. The service log reads `fx_rates: refresh ok source=ecb fixings=6 through=2026-12-18`. A Monday 00:20Z run whose newest fixing is Friday's is correct, because the ECB publishes no weekend fixings. A PROD read (Supabase MCP, marker query first) shows `benchmark_prices` symbol `EUR` max(date) = 2026-12-18. Sentry shows no FX error events.

With these readings no human item is open, and the status moves to `passed`.

### Gaps Summary

No gaps. Every must-have in the four plans and the four roadmap success criteria is present, wired, tested and (for the gates) shown to fail when neutered. The phase was held at `human_needed` only for what cannot be established from the repository: the PROD backfill and its sampled-day match, whether the Sentry or Vercel alert reaches a person, and the first live scheduled run. All three were read on PROD on 2026-12-20 and 2026-12-21 (the alert as a rule in place, its delivery unexercised), and the report is `passed`.

---

_Verified: 2026-12-20T09:30:00Z_
_Verifier: Claude (gsd-verifier)_
