---
phase: 290-fxrates
reviewed: 2026-12-20T05:50:00Z
depth: standard
files_reviewed: 28
files_reviewed_list:
  - analytics-service/docs/STATUS_CONTRACT.md
  - analytics-service/routers/cron.py
  - analytics-service/scripts/backfill_eur_fixings.py
  - analytics-service/services/fx_rates.py
  - analytics-service/tests/fx_fakes.py
  - analytics-service/tests/test_backfill_eur_fixings.py
  - analytics-service/tests/test_fx_rates.py
  - analytics-service/tests/test_fx_refresh.py
  - analytics-service/tests/test_fx_refresh_seam_margin.py
  - analytics-service/tests/test_fx_sources.py
  - analytics-service/tests/test_limiter_route_coverage.py
  - src/__tests__/vercel-cron-limits.test.ts
  - src/app/api/cron/refresh-fx/route.test.ts
  - src/app/api/cron/refresh-fx/route.ts
  - src/lib/analytics-client.ts
  - src/lib/analytics-schemas.ts
  - src/lib/api/limiter-ordering.test.ts
  - src/lib/resilient-fetch.ts
  - src/lib/resilient-fetch.wiring.test.ts
  - src/lib/seam-budgets.invariant.test.ts
  - src/lib/seam-constants.pin.test.ts
  - src/lib/seam-log-coverage.test.ts
  - src/lib/seam-ratelimit-posture.invariant.test.ts
  - src/lib/seam-retry-registry.test.ts
  - src/lib/seam-retry-registry.ts
  - src/lib/seam-venue-vocabulary.invariant.test.ts
  - src/lib/wizardErrors.ts
  - vercel.json
findings:
  critical: 0
  warning: 3
  info: 7
  total: 10
  necessity: 0
status: issues_found
---

# Phase 290: Code Review Report

**Reviewed:** 2026-12-20T05:50:00Z
**Depth:** standard, with cross-file checks on the money path
**Files Reviewed:** 28
**Status:** issues_found

## Summary

Scope: the diff `cb1825722..HEAD` on branch `phase-290-fxrates`, limited to the 28 files above. For `routers/cron.py`, only the appended `fx_refresh` section was reviewed.

The nightly money path holds up under tracing:
- **Orientation.** The ECB series key is gated per row. Frankfurter's base and quote are gated, and an inverse-pair test exists.
- **Decimal handling.** Source values are parsed as Decimal, written as a float and read back as `Decimal(str(...))`. The round trip is exact for 4-decimal values, and comparing Decimals with `!=` is numeric, so trailing zeros do not cause false mismatches.
- **Window and plausibility guards** refuse the whole payload, not single rows.
- **Carry rule.** At most 4 days. I hand-checked every TARGET holiday layout (Easter; Christmas on each weekday; New Year; 1 May) and none needs more than 4.
- **Error contract.** Every arm, including the deadline and the unexpected-exception arm, is a 500 `FX_REFRESH_FAILED`. None is a 503. Details carry type names, dates and counts only.
- **Budget chain.** 85 s (service) < 100 s (seam) < 120 s (route) is pinned on both sides. The tail after a seam deadline has the same shape as the shipped BTC cron: `captureToSentry` awaits the capture and has no long flush bound.
- **Cron route order.** CRON_SECRET is checked first, then the limiter, then the service call.
- **Existing readers.** I checked every `benchmark_prices` reader in the Python service, TypeScript, the baseline SQL and `docs/runbooks/mt5-parity/capture-btc.sql`. Each one filters `symbol = 'BTC'` or is only ever called with `"BTC"`, so no existing consumer can read EUR rows.

The defects are in two places:
- **What happens after a read-back mismatch** (WR-01).
- **The backfill script's proof logic.** It writes values it already knows conflict (WR-02), and it proves only one direction of table equality (WR-03).

Measured at HEAD:
- The five FX pytest files ran with system Python 3.14 (not the Dockerfile's 3.12): **87 passed**.
- `route.test.ts`, `seam-budgets.invariant.test.ts` and `seam-constants.pin.test.ts` ran: **219 passed**.
- I did not run the other TypeScript invariant files.
- Every finding below marked "probe" was reproduced with a scratch script outside the repo, driving the real code with the phase's own fakes. No source file was modified.

Necessity was assessed against `necessity-review.md`. No finding qualifies: every guard sits on network or store data, which is a trust boundary.

## Warnings

### WR-01: A revised or disagreeing stored fixing pages for about 7 nights, then goes silent with the old value kept, and the remedy is not in any shipped file

**Severity:** MEDIUM. Data-integrity.

**File:** `analytics-service/services/fx_rates.py:496-531`

**Issue:** Each night the job refetches from `newest_before - 7 days` (line 499). Writes are insert-only, so a date that is already stored keeps its old value. The read-back (line 524) then flags it with the "FX refresh mismatch" 500. That is correct while the date is inside the window.

Once `newest_before - 7` moves past the date, nothing fetches it again. No comparison runs, and the job answers 200 every night while the table keeps a value the source no longer publishes.

Two cases lead here:
- an ECB revision;
- a row the Frankfurter fallback or the backfill wrote whose value the ECB later disagrees with (RESEARCH assumption A4).

Phase 291 will convert money with that value.

Traced by hand:
- On mismatch nights the new fixings are still written, because the write precedes the compare. Only the alarm fires.
- `test_read_back_mismatch_keeps_the_stored_value_and_pages` pins the page. No test pins the silent tail.
- The remedy ("confirm the ECB value, delete that `(symbol='EUR', date)` row, let the next run rewrite it") exists only in `290-01-SUMMARY.md` under `.planning/`. The ship filter keeps `.planning/` off `main`. `grep` finds it in no runbook, no docstring and not in STATUS_CONTRACT row S-33. The person paged has nowhere shipped to read what to do.
- That remedy is also a deletion. The standing rule is to keep data unless told otherwise, so it needs an explicit founder ruling before it becomes the documented procedure.

**Fix:** Insert-only is a locked decision, so leave the design alone. Make the tail explicit and shipped:
1. Add the remedy, and the fact that the alarm self-silences, to the S-33 row in `analytics-service/docs/STATUS_CONTRACT.md` and to the docstring of `refresh_eur_fixings`, next to the `read_back_mismatch` arm.
2. Add a test that pins the silent tail, so it is accepted behaviour and not an accident. Seed a differing value on date d, advance the clock until `newest - 7 > d`, and assert the 200 together with the unchanged stored value.
3. Optional, and needs no new fetch: also compare `stored` against the previous night's source for `[since, newest_before]`. Or log a WARNING that names the date (not the value) the first night after a mismatch drops out of the window.

### WR-02: The backfill writes the first-seen value of a date it knows has two different source values, so insert-only makes an unproven value permanent

**Severity:** MEDIUM. Data-integrity.

**File:** `analytics-service/scripts/backfill_eur_fixings.py:216-221, 236, 255-260`

**Issue:**
- `merged.setdefault(day, value)` keeps the first value and records the date in `conflicts`.
- `write_eur_fixings(merged)` then runs unconditionally (line 221), before any refusal.
- Because the write is insert-only, the first-seen value becomes permanent, and a rerun cannot correct it.
- `mismatched` (line 236) compares `stored` against `merged`, which holds the first-seen value, so it reports 0. The second value is never compared with anything.
- The run does exit 1, but the table now holds a value the script itself could not decide.

**Probe:**
- Setup: the ECB failed both windows. Frankfurter answered 2025-12-31 in the 2025 window and again, at a different value, in the 2026 window (a holiday `from` is answered with the prior fixing).
- Output: `FAIL: 1 date(s) fetched twice with different values (first 2025-12-31)`, exit 1, `mismatched=0`, and the 2025-window value stored.

No test reaches the `conflicts` arm. `grep -n "conflict\|twice" analytics-service/tests/test_backfill_eur_fixings.py` returns nothing, so this exit-1 arm can be deleted with every test still green.

**Fix:**
```python
for day in conflicts:
    merged.pop(day, None)          # never write a value the sources disagree on
# (or: if conflicts: print the FAIL line and return 1 BEFORE write_eur_fixings)
```
Add a test with two windows that return one date at two values. Assert exit 1, the FAIL line, and that the date is **absent** from the store.

### WR-03: The backfill's proof is one-directional; a stray EUR row no source returned passes as "equal to the ECB" with exit 0

**Severity:** MEDIUM. Data-integrity, a proof gap; the likelihood is low.

**File:** `analytics-service/scripts/backfill_eur_fixings.py:236-238, 287-290`

**Issue:**
- The checks prove fetched ⊆ stored with equal values, and that ECB empty-observation days are absent.
- Nothing checks stored ⊆ fetched, and `after.n_rows` is never compared with `len(merged)`.
- A row on a date the ECB never published, such as a Saturday, would be served by `rate_for_day` as a real fixing and carried for up to 4 days. That breaks "only real fixings are stored".
- The output still claims success: `ok: N fixings stored and equal to the ECB`.

No writer in the repo can produce such a row today, so the likelihood is low. The script exists to prove the table, though.

**Probe:**
- Setup: a stray EUR row seeded on Saturday 2025-12-27, with both windows answered by the ECB.
- Output: `after: … rows=5`, `compared=4 mismatched=0 missing=0`, `ok: 4 fixings stored and equal to the ECB`, **exit 0**.

**Fix:**
```python
first, last = date(FIRST_YEAR, 1, 1), today
extra = sorted(d for d in stored if first <= d <= last and d not in merged)
if extra:
    failed = True
    print(f"FAIL: {len(extra)} stored EUR row(s) no source returned (first {extra[0].isoformat()})")
```
Known benign trigger: a fixing published between this run's current-year fetch and its read-back. That yields exit 1, and a rerun clears it. Add a test that seeds a stray weekend row and asserts exit 1.

## Info

### IN-01: `csv.Error` escapes the ECB-to-Frankfurter fallback

**Severity:** LOW.

**File:** `analytics-service/services/fx_rates.py:143-149, 301, 305`; `analytics-service/scripts/backfill_eur_fixings.py:66`

**Issue:**
- `csv.DictReader` raises `csv.Error` for a field over 131072 characters, for example a one-line HTML page served with a 200.
- `csv.Error` is in neither `except` tuple and not in the backfill's `_SOURCE_FAILURES`.
- Probe: an ECB 200 whose body has a 200 000-character line made `fetch_fixings_chain` raise `Error`. The only request in the transport log was to the ECB host, so Frankfurter was never asked.
- Through the route this is still a 500 `FX_REFRESH_FAILED` (the unexpected arm), so it pages. What is lost is the fallback that the binding decision says a parse failure gets.
- In the backfill it is a traceback with no per-window FAIL line.

**Fix:** In `parse_ecb_csv`, wrap the reader loop in `except csv.Error as exc: raise FxSourceError("ecb: unreadable csv") from exc`.

### IN-02: A duplicate date inside one payload silently takes the last value

**Severity:** LOW.

**File:** `analytics-service/services/fx_rates.py:164-172, 213`

**Issue:**
- Probe: an ECB body with 2026-04-01 at two values returned only the second.
- The same date both valued and empty lands in **both** `fixings` and `empty_days`. The backfill would then flag it, loudly; the nightly job would store the valued one.
- Frankfurter also takes the last value.
- Both parsers otherwise fail the whole source on any oddity, so this one gap is inconsistent.

**Fix:** Raise `FxSourceError("ecb: duplicate TIME_PERIOD")` (and the Frankfurter equivalent) when a date is seen twice.

### IN-03: The comment saying Christmas and New Year gaps are 3 days is wrong

**Severity:** INFO.

**File:** `analytics-service/services/fx_rates.py:46-48`

**Issue:** The comment says "Christmas and New Year are 3". Christmas 2025 runs from the 24th (Wednesday) to the 29th (Monday), so the 28th is 4 days old. Christmas 2023 runs from the 22nd (Friday) to the 27th, so the 26th is 4 days old. `test_christmas_2025_carries_the_24th_for_ages_one_to_four` pins 4 itself. The limit of 4 is still sufficient. CONTEXT carries the same claim.

**Fix:** Change the comment to "Easter and some Christmas layouts are 4".

### IN-04: The nightly job ignores ECB empty observations

**Severity:** LOW.

**File:** `analytics-service/services/fx_rates.py:501-531`

**Issue:** `fetched.empty_days` is dropped. If the ECB later reports a stored date as empty (a withdrawn value), only the one-time backfill would notice it.

**Fix:** In the read-back, fail `read_back_mismatch` when `set(fetched.empty_days) & set(stored)` is non-empty.

### IN-05: A read-back mismatch hides a stale feed

**Severity:** LOW.

**File:** `analytics-service/services/fx_rates.py:524-543`

**Issue:** `read_back_mismatch` is raised before `newest_over_limit` is evaluated. During a WR-01 tail, a feed that is also stale reports only "mismatch". Both arms page as `FX_REFRESH_FAILED`, so only the diagnosis is affected.

**Fix:** Evaluate both and name both in the detail.

### IN-06: The fake store cannot fail on precision or on an unselected column

**Severity:** INFO. A test-fidelity residual.

**File:** `analytics-service/tests/fx_fakes.py:67-69, 137, 172-174`

**Issue:** `FakeFxStore` stores Python floats and ignores the `select()` column list. A regression that writes or reads a lossy value, or that reads a column it did not select, cannot go red against it. Real PostgREST returns `numeric` as a JSON number, which matches the fake's default, and `values_as_str` covers the string shape, so this is not a defect today.

**Fix:** None required. If Phase 291 adds precision-sensitive reads, store `Decimal` in the fake and honour the column list.

### IN-07: Stale comment, and the cron count is now at its ceiling

**Severity:** INFO.

**File:** `analytics-service/routers/cron.py` (the `_FX_REFRESH_DEADLINE_S` comment); `vercel.json:16`

**Issue:**
- The comment says the seam row "arrives with the cron route in this phase's plan 290-03". It has arrived.
- `vercel.json` now holds 10 crons, which equals `MAX_CRONS_ALLOWED`, as `vercel-cron-limits.test.ts` notes. The next Vercel cron needs a decision on the cap first.

**Fix:** Update the comment. Record the cron ceiling where the next phase will see it.

---

_Reviewed: 2026-12-20T05:50:00Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: standard_
