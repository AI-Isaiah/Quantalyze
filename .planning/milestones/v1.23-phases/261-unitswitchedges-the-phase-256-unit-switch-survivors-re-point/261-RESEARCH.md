# Phase 261: UNITSWITCHEDGES - Research

**Researched:** 2026-12-01
**Domain:** the Phase 256 OKX unit-switch seam (`analytics-service`: the two-segment USD builder, the stored `unit_segments` record, the nightly derive in strategy and key mode) plus one factsheet line (`src/lib/factsheet/unit-segments.ts`)
**Confidence:** HIGH on the code facts and on the three money-math designs (each was prototyped in a scratch copy and matched an independent NAV oracle to 1e-15); MEDIUM on two derive-level consequences that need a coordinator ruling (Open Questions 1 and 2)

<user_constraints>
## User Constraints (from CONTEXT.md)

### Locked Decisions

#### R3-02: what the stored record binds to
- Coordinator decision 2026-12-01 (a technical choice inside the ROADMAP's "the stored record binds to the exchange account, not the key"), option A of three: the record gains an `account_binding` beside the existing `key_binding`. It is an HMAC-SHA256 of (the record's scope + the key's `api_keys.venue_account_id`, the OKX `account/config` uid) under an existing server-side secret, never the uid itself and never a plain hash (an OKX uid is a ~17-digit number a visitor could brute-force from an anon-readable column, the R3-01 lesson). A stored record is accepted when EITHER binding matches the current key; every derive rewrites both. A key with no stamped `venue_account_id`, or a worker with no secret, writes and matches the key binding only (today's behaviour). No migration. — **Reversibility:** costly — every stored record and the anon-readable `unit_segments` column carry the field, and changing the digest or secret later un-binds every record. Rejected: (B) a plain salted SHA-256 of the uid (brute-forceable); (C) matching the old key's digest among the owner's same-account keys (fails when the old key is deleted before the next nightly derive, the usual re-point flow, because ApiKeyManager hard-deletes keys).
- Known limit, recorded and not fixed: a secret rotation together with a re-point before the next derive un-binds the record (each alone does not). Marks are read per key, so after a re-point the new key has no marks before its own first day (see Deferred).
- A different-account re-point still derives from scratch (R2-05 stands).

#### R3-07: a key with no mark before the coin
- Founder ruling 2026-12-01 (in chat, relayed by the coordinator), verbatim: "Estimate from holdings". Option B of three offered: (A) name the rescale with a DQ warning; (B) value the held BTC's daily move on the mixed days from `allocator_holdings` and fold it into the USD run; (C) both. — **Reversibility:** costly — a new money-math path whose estimates become stored history.
- Rule: on each mixed day d (after `mixed_from_day`, through S) that the USD run rolls back through, the unbooked move `U_d = qty(d-1) x (close_d - close_{d-1})` is added to the booked P&L, with `qty(d-1)` = the spot coin `value_usd` of the holdings row describing the end of d-1 (stamped asof d) divided by `close_{d-1}`. The estimate's nature is documented in code: holdings are snapshots taken around 01:00Z on the asof day and valued at their own price, so the quantity is approximate by the coin's move between the day's close and the snapshot.
- Scope: only keys with no mark on or before `mixed_from_day` (the R3-07 regime, plus the R3-04 regime where the first mark falls inside the move). Where a mark predates the move nothing changes, so the founder's account (first mark 2026-10-26) is byte-identical in strategy and key mode (SC-2).
- An estimated mixed day is not withheld: it gets its estimated return in the headline and in the USD segment, and is listed in `estimated_days` (never also in `withheld_days`).
- The new path needs an independent oracle test (a money-math invariant computed without the builder, e.g. the true NAV path of the 256 round-3 fixture), not a re-run of the code under test.
- A mixed day with no holdings row is never given an invented value. Coordinator decision 2026-12-01 (house rule: never invent data), option A of three: all or nothing per run. If every mixed day the run rolls back through has a holdings row, the run is estimated. If any lacks one, that run makes no estimate: its mixed days are withheld by name (the Phase 256 behaviour) and the row carries a DQ warning `mixed_days_unvalued` (complete_with_warnings) saying the earlier USD returns are not adjusted for the coin held during the move. Rejected: (B) a missing day's move read as zero, (C) only the missing day withheld around a zero; both invent a value, because one unknown move makes every earlier level unknown. Key mode adds the withheld days to `key_inputs.unpriced_days` in both cases, so the compose names them.
- Coordinator decision 2026-12-01: the estimated days are named to viewers. The record gains an additive `estimated_days` list, and the factsheet adds one line beside the existing unit-switch notes, draft copy: "USD returns on N days of the move into BTC are estimated from daily holdings: <days>." (unit and dates from the record, app date format; no literal unit or date in code).

#### Decided autonomously
- [R3-04] Q: 'What happens when the first mark falls on a mixed day (mixed_from_day < first_mark <= S) and the run is NOT estimated (a holdings row is missing, per the R3-07 ruling; an estimated run carries U_d on those days, publishes them as estimated_days and withholds nothing)' → Selected: 'That mark day is withheld too (the withholding condition becomes <= first_mark in that case), so r_S is NaN, apply_marks rule 4 pins the mark with no row and the next mark chains from it; the day is named in withheld_days like the other mixed days' — one comparison in the builder, the review's own fix text.
- [R3-05] Q: 'How does the early (mark-anchored) run place a flow that rule 10 moves into the first mark' → Selected: 'By the same rule as apply_marks: the amount placed_flow_instants moves into first_mark counts as a flow ON first_mark in the early run and is left out of first_mark + 1, so the early run and the apply agree; the first mark's read_at and the derive's flow instants reach the builder as inputs (the builder stays pure)' — local to the builder's early run and its caller.
- [SF3-01] Q: 'Where does mixed_from_day come from once the coin bills leave the bills window, or the switch comes from the stored record' → Selected: 'The record persists mixed_from_day (an ISO day, additive field in unit_segments v1 and in the key_inputs record); the derive uses the earlier of the census first day and the stored day, and the stored one when the census has no coin bill' — additive JSON field that old readers ignore (the TS parser ignores unknown keys).
- [SC-2] Q: 'How is the founder's account pinned' → Selected: 'A regression arm on the measured shape (marks from before the coin, S = 11-20, the 256 founder fixture) asserting the headline and unit_segments are byte-equal before and after the phase' — test-only.
- [PROOF-01] Q: 'Gate shape' → Selected: 'Each gate RED on the Phase 256 code or a neutered copy with its named arm first, restored from a byte backup (cp back, cmp), then GREEN, recorded verbatim in the plan SUMMARY' — test-only (ROADMAP SC-3).

### Claude's Discretion
- Internal names, test file placement, and how the plans split the five items (the shared builder/payload files mean they should land in one PR unless the planner finds a reason to split).

### Deferred Ideas (OUT OF SCOPE)
- Reading marks across the keys of one account after a re-point (the new key has no marks before its own first day, so a re-point inside the bills window rebuilds those USD days on the R3-07 path). Predates round 3 (the review says so) and would risk moving the founder's figures (4 keys on one account). Recorded as a known limit, not booked unless the founder asks.

Out of scope (CONTEXT `<domain>`): R3-01, R3-03, R3-06, SF3-02, SF3-03 (fixed before 256 shipped); the three Phase 262 parts (262 owns them, and SF3-01 re-bases on 262's `bills_from_day` funding bound, already on main); the four Phase 263 OKXREACHEDGES limits; a second switch; reading marks across the keys of one account.
</user_constraints>

<phase_requirements>
## Phase Requirements

No requirement IDs are mapped (ROADMAP: "Requirements: none mapped (routed review survivors from Phase 256)"). The five survivors are the units of work. Success criteria are the ROADMAP's three: (1) each survivor has a test RED on the Phase 256 code and GREEN after; (2) the founder's switched account's figures do not move (pinned regression arm); (3) PROOF-01.

| Unit | Source | Research support |
|------|--------|------------------|
| R3-02 | 256-REVIEW round 3 | Section "R3-02 change set": HMAC `account_binding`, strategy-mode read, harness changes, test arms |
| R3-04 | same | Section "R3-04 / R3-05": withhold the first-mark day in the non-estimated regime; estimated regime carries it |
| R3-05 | same | Section "R3-04 / R3-05": the moved flow counts ON the first mark in the early run |
| R3-07 | same + founder ruling | Section "R3-07 change set": estimate, all-or-nothing, `estimated_days`, `mixed_days_unvalued`, key mode |
| SF3-01 | same (silent-failure hunter) | Section "SF3-01": persist `mixed_from_day`, `min(census, stored)` |
</phase_requirements>

## Summary

All five defects live in two files and one reader. `unit_switch_series.py::build_switched_series` (the pure builder) owns R3-04, R3-05 and the R3-07 estimate. `job_worker.py` owns the record (`_unit_segments_payload`, `_read_stored_unit_segments`, `_key_binding`), the wiring of the builder's inputs (`_book_switched_series`), and the key-mode inputs (`_switched_key_usd`). `src/lib/factsheet/unit-segments.ts` owns the one new viewer line. No migration and no new package are needed: the `unit_segments` column only has an object CHECK, so additive JSON fields are free.

I reproduced the review's RED figures at HEAD with the real builder and the real `apply_marks`, and prototyped all three money-math fixes in a scratch copy of the builder (the repo is untouched). Against an independent NAV oracle written from the scenario (never from the builder): the R3-07 estimate and the R3-04 estimated regime match the true return on every day 11-06 to 11-20 to within 1.8e-16, the R3-05 early-run fix gives +1.08696 % / +1.07527 % exactly as the true returns, and the R3-04 non-estimated regime pins the first mark with no row so the next mark chains and reads the true +1.26786 %. The designs are therefore sound; the plan's job is wiring, gating, persistence and tests.

Two things the CONTEXT did not know and the planner must see. (1) Adding the withheld days to a switched key's `key_inputs.unpriced_days` (the locked R3-07 key-mode ruling) turns today's benign `missing_return_inside_coverage` compose flag into a BLOCKING `key_inputs_mismatch` on the no-marks shape, measured below. That needs a coordinator ruling before the plan locks (Open Question 2). (2) A replacement key that is not yet stamped with `venue_account_id` falls back to the key binding only, so the R3-02 fix does not reach it (Open Question 1; the CONTEXT already locks this behaviour, it needs a test arm and a named log line, not a redesign).

**Primary recommendation:** One PR, one wave of builder changes (R3-04, R3-05, R3-07 behind a single regime gate `mixed_from_day is not None and (first_mark is None or first_mark > mixed_from_day)`), then the derive wiring (holdings stash, flow instants, mark `read_at`, persisted `mixed_from_day`, `account_binding`), then the TS line; every gate RED first on the 256 code. Take the independent oracle from `_r2_true_nav`-style scenario code in the test, never from the builder.

## Architectural Responsibility Map

| Capability | Primary Tier | Secondary Tier | Rationale |
|------------|-------------|----------------|-----------|
| Estimate U_d, early-run flow placement, withhold rule | API / Backend (analytics-service pure builder) | — | Money math; the builder is pure (no I/O) and stays pure: holdings values, flow instants and read times arrive as inputs |
| Read holdings, marks, flow instants; persist the record | API / Backend (derive in `job_worker.py`) | Database / Storage (`strategy_analytics.unit_segments`, `allocator_equity_derived` key_inputs) | The derive already reads `allocator_holdings` and marks; the record is worker-written JSONB |
| Account binding (HMAC) | API / Backend | Database (anon-readable column carries only the digest) | The secret never leaves the worker; anon can read the column, so only a keyed digest may sit there |
| Name estimated days to viewers | Browser / Client + Frontend Server (factsheet payload parse and render) | API (writes `estimated_days`) | `parseUnitSegments` is the one boundary parser; copy composes in `unit-segments.ts` |
| Key-mode compose naming | API / Backend (`allocator_equity_compose`) | — | Reads `key_inputs.unpriced_days`; hazard measured below |

## Standard Stack

### Core
| Library | Version | Purpose | Why Standard |
|---------|---------|---------|--------------|
| `hmac` + `hashlib` (Python stdlib) | stdlib | HMAC-SHA256 account binding | Same primitives `services/rate_limit.py` already uses (`import hmac`, `hmac.new(secret.encode("utf-8"), ..., hashlib.sha256)`, `hmac.compare_digest`) [VERIFIED: analytics-service/services/rate_limit.py:127, 388-394] |
| pandas | 3.0.1 locally, whatever `requirements.txt` pins in CI (Python 3.12) | the builder's series arithmetic | Already the builder's engine; no change [VERIFIED: `python3 -c "import pandas"` printed 3.0.1; ci.yml `python-version: "3.12"`] |

### Supporting
None. No new dependency in `analytics-service` or `package.json`.

### Alternatives Considered
| Instead of | Could Use | Tradeoff |
|------------|-----------|----------|
| `INTERNAL_API_TOKEN` as the HMAC key | `KEK` | `KEK` is the worker-only Fernet root key (`get_kek()` raises `RuntimeError("KEK environment variable is required for encryption")`, so the derive cannot run without it) but reusing the credential-encryption root as a MAC key mixes purposes and ties the binding to KEK rotation. `INTERNAL_API_TOKEN` is the CONTEXT's named precedent. Choice is `[ASSUMED]` pending coordinator confirmation (costly to reverse; see A1) |
| A new derived key (`HKDF(INTERNAL_API_TOKEN, "unit_segments.account_binding.v1")`) | the raw token | HKDF would isolate the purpose but adds a primitive; a fixed domain-separation prefix inside the HMAC message gives the same isolation with no new code path. Use the prefix |

**Installation:** none.

**Version verification:** no package is added, so the `npm view` / `pip index` checks do not apply.

## Package Legitimacy Audit

No external package is installed or recommended in this phase. `gsd-tools query package-legitimacy check` was not run because there is nothing to check.

**Packages removed due to [SLOP] verdict:** none
**Packages flagged as suspicious [SUS]:** none

## Architecture Patterns

### System Architecture Diagram

```
 nightly derive (strategy mode | key mode), OKX
 ctx.key_row  --select("*")-->  venue_account_id, id
        |
        v
 _read_stored_unit_segments  --accepts record if key_binding OR account_binding matches-->  _stored_segments, _stored_switch
        |                                                                                   + stored mixed_from_day   (SF3-01)
        v
 fetch_all_trades --> resolver _resolve_unit_switch(census)
        |                 reads allocator_holdings -> end_of_day_holdings_from_rows -> derive_unit_switch
        |                 STASH the normalised EOD holdings (proposed nonlocal)        (R3-07: no second read)
        v
 UnitSwitchRead(switch, census, stable_by_day, coin_by_day)
        |
        v
 _book_switched_series
   inputs: split, funding, flows(booked), closes, read_key_marks(this key)
           + mixed_from_day = min(census first day, stored)              (SF3-01)
           + coin_value_by_eod from the stash                             (R3-07)
           + flow_instants=_event_flow_instants, first mark read_at       (R3-05)
        v
 build_switched_series (pure)
   regime = mixed_from_day set AND (no mark <= S OR first mark > mixed_from_day)
     regime false -> byte-identical to Phase 256 (founder shape)
     regime true  -> horizon = first mark (R3-04) or S
                     every mixed day in (mixed_from_day, horizon] has holdings value AND both closes?
                       yes -> U_d added to usd P&L of THAT run -> estimated_days, no withhold
                       no  -> no estimate: withhold (mixed_from_day, horizon] (horizon day included
                              when horizon is a mark day), flag mixed_days_unvalued
   early run (first mark): flows <= mark day + the amount rule 10 moves into the mark   (R3-05)
        v
 headline --> apply_marks (unchanged) --> csv_daily_returns
        v
 _unit_segments_payload: key_binding + account_binding + mixed_from_day + estimated_days + withheld_days
        |                   strategy mode -> strategy_analytics.unit_segments (anon-readable)
        |                   key mode      -> key_inputs payload (+ unpriced_days gains withheld days: Open Question 2)
        v
 factsheet: parseUnitSegments -> estimatedDays -> one new masthead line
```

### Recommended Project Structure

No new directories. Proposed names are marked (proposed):
```
analytics-service/services/unit_switch_series.py   # builder: regime gate, estimate, early-run flow, estimated_days, flag
analytics-service/services/job_worker.py           # _account_binding (proposed), record fields, holdings stash, wiring
analytics-service/services/nav_twr.py              # NAV_TWR_GUARD_KEYS + NavTWRMeta: mixed_days_unvalued
analytics-service/services/analytics_runner.py     # data_quality_flags TypedDict: mixed_days_unvalued
src/lib/factsheet/unit-segments.ts                 # estimatedDays, unitSwitchEstimatedNote
analytics-service/tests/test_unit_switch_edges.py  # (proposed) builder-level RED/GREEN arms + oracle
analytics-service/tests/test_okx_unit_switch_edges.py  # (proposed) derive-level arms (R3-02, SC-2, SF3-01, flag, key mode)
```

### Verified starting facts (read this session)

- Builder inputs and the early run. [VERIFIED: analytics-service/services/unit_switch_series.py:353-378]
  ```
  first_mark = min((d for d in (usd_marks or {}) if d <= last_usd_day), default=None)
  ...
              external_flows=[f for f in flows_usd_side if str(f[0])[:10] <= first_mark],
  ...
                  and (first_mark is None or ts.date().isoformat() < first_mark)
  ```
- Withheld days are part of `unpriced_days` inside the builder and are split out by `_unit_segments_payload` (`withheld_fresh`). [VERIFIED: unit_switch_series.py:400-403 `unpriced_days = withheld_usd_days + tuple(`; job_worker.py `withheld_fresh = set(switched.withheld_days)`]
- `ctx.key_row` selects every column in both modes. [VERIFIED: job_worker.py:1626-1634 `supabase.table("api_keys").select("*")` (strategy preflight via `_load_strategy_and_key`), and `_allocator_key_preflight` `.select("*")`] So `ctx.key_row.get("venue_account_id")` is available; no select change.
- The key-mode record is read by KEY id, so a new key never sees an old key's record. [VERIFIED: job_worker.py `_read_stored_unit_segments`: `.eq("kind", "key_inputs:" + api_key_id)`]. Consequence: `account_binding` can only change behaviour in STRATEGY mode (the strategy row `strategy_analytics.unit_segments` is strategy-keyed and survives a re-point). Recommend writing both bindings in both modes (one payload function, no mode branch) and stating that the key-mode account binding is inert; a re-pointed key in key mode still derives from scratch (it has no record), which is a recorded limit, not a defect of this phase.
- Local environment: system `python3` is 3.14.3 (pandas 3.0.1, mypy 2.0.0); `python` is not on PATH. CI runs 3.12. Baseline at HEAD before any edit: `tests/test_unit_switch_series.py` 34 passed (17.7 s); `tests/test_unit_switch.py tests/test_okx_unit_switch_derive.py tests/test_okx_unit_switch_key_mode.py tests/test_okx_unit_switch_readers.py tests/test_okx_unit_switch_fetch.py` 178 passed (29 s). [VERIFIED: pytest runs this session]

### R3-02 change set (the HMAC account binding)

**Secret and absence behaviour.**
- Key: `os.getenv("INTERNAL_API_TOKEN")`, read at call time (the `rate_limit.py` precedent reads it inside the function). The service lists it among its required platform secrets [VERIFIED: analytics-service/main.py:170-173 `REQUIRED_PLATFORM_SECRETS: Final[tuple[str, ...]] = ( "SERVICE_KEY", "INTERNAL_API_TOKEN", )`] and the worker runs inside the one API process [CITED: analytics-service/Dockerfile header: "the worker was merged into the API process"]. `tests/conftest.py` does not set it (grep: no hit), so every existing derive test sees it unset and stays on the key binding only, byte-identical.
- Empty or unset secret, or `venue_account_id` not a non-blank `str`: `_account_binding(...)` returns `None`; the record then carries `key_binding` only and the read path matches on it only. No exception, no log of a value.
- Message: `f"unit_segments.account_binding.v1:{scope}:{venue_account_id}"` where `scope` is the strategy id (strategy mode) or the allocator id (key mode), the same `binding_scope` `_key_binding` takes. The fixed prefix is the domain separation; `scope` makes the digest differ per strategy so the anon-readable column cannot show two strategies share an account (the property the existing test `test_the_key_binding_differs_per_strategy_for_the_same_key` pins for the key binding).
- Digest: `hmac.new(secret.encode("utf-8"), message.encode("utf-8"), hashlib.sha256).hexdigest()`; compare with `hmac.compare_digest`.

**Read path** (`_read_stored_unit_segments`, strategy and key mode share it). Today: `if stored.get("key_binding") != _key_binding(ctx.key_row["id"], scope): return None`. New: accept when the key binding matches OR (`current_account_binding is not None` and `hmac.compare_digest(str(stored.get("account_binding", "")), current_account_binding)`). Otherwise `None` (derive from scratch, R2-05 stands). Add one WARNING log line when a record exists but matches neither binding, naming only the funding label and a closed token (no id, no digest): today this case is silent, and beyond the bills window it ends in `unit_segments: null` (Open Question 1).

**Write path** (`_unit_segments_payload`): add `account_binding` present-only (omit when `None`), beside `key_binding`. Add the venue account id as a keyword argument `venue_account_id: str | None` at both call sites (key mode, `job_worker.py` near `_key_inputs_payload["unit_segments"] = _unit_segments_payload(`; strategy mode, `_unit_segments_record = (_unit_segments_payload(`). Every derive rewrites both fields.

**Tests (derive harness).** `tests/fixtures/okx_unit_switch_derive_harness.py` hardcodes `ctx.key_row = {"id": "key-sw", "exchange": "okx", "user_id": "user-sw"}` [VERIFIED: harness line 206]. It needs two new optional parameters on `run_switched_derive`/`_build_ctx`: `key_id: str = "key-sw"` and `venue_account_id: str | None = None` (put both into `key_row`). Arms (all use `monkeypatch.setenv("INTERNAL_API_TOKEN", "test-secret")`, and the founder-shaped first derive to produce the record, then a second derive with the new key):
1. Same-account re-point INSIDE the bills window: second derive uses key `key-new`, same `venue_account_id`, holdings only for the last few days, founder bills. RED on the 256 code (`ambiguous_boundary`, permanent), GREEN: DONE, `unit_switch` unchanged, record carried.
2. Same-account re-point BEYOND the bills window: reuse `_aged_bills(cal)` with `ex.OKX_BILLS_REACH_DAYS` cut to 5 as the CR-02 test does [VERIFIED: tests/test_okx_unit_switch_derive.py:340-376]. RED: `unit_segments` is `None` and no `unit_switch` flag; GREEN: switch kept.
3. Different account (`venue_account_id` differs): derives from scratch, as `test_a_record_of_another_key_is_ignored...` does today.
4. Record present but the new key is unstamped (`venue_account_id=None`) or the secret unset: today's behaviour (key binding only); pin it so the locked decision is a test.
5. The record never contains the uid or the secret: `assert uid not in json.dumps(stored)`, `account_binding != sha256(f"{scope}:{uid}")`, length 64, differs across two scopes, differs across two uids.
6. Round trip: the second derive's record holds BOTH bindings, the new key's key binding and the same account binding.

**Timing evidence for Open Question 1.** The connect routes stamp at insert and refuse a same-owner live duplicate with "This exchange account is already connected on your account. Use the key you already have, or disconnect it first." [VERIFIED: src/app/api/strategies/create-with-key/route.ts:864]. The partial unique index is `ON public.api_keys (user_id, exchange, venue_account_id) WHERE venue_account_id IS NOT NULL AND disconnected_at IS NULL` [VERIFIED: supabase/migrations/20260812083206_api_keys_venue_account_id.sql:465-467]. A key that cannot stamp because a live holder exists stays NULL and is marked as sharing, and "its next poll tries the stamp again and succeeds once the holder has left" [VERIFIED: analytics-service/services/account_identity.py `_mark_shared` docstring]. So the usual flows (disconnect old, add new; or add new, delete old, wait for the next poll) end with a stamped new key, but a derive that runs between the delete and the stamp sees `venue_account_id` NULL.

### R3-07 change set (estimate from holdings)

**Reuse the holdings the resolver already reads.** `_resolve_unit_switch` reads `allocator_holdings` for this key (paged, `_read_holdings`) and calls `derive_unit_switch(census, end_of_day_holdings_from_rows(holdings_rows), _okx_ccy_share, prior=_stored_switch)` [VERIFIED: job_worker.py `_resolve_unit_switch`]. It is awaited once per derive, from `fetch_all_trades` (the harness asserts `resolver_awaits == 1`) or explicitly in the CR-02 prior arm (`_kept = await _resolve_unit_switch({})`). Proposed: declare a derive-scope `_switch_eod_holdings: EndOfDayHoldings | None = None` next to `_stored_switch`, and have `_resolve_unit_switch` assign the normalised list to it (`nonlocal`) before calling `derive_unit_switch`. `_book_switched_series` is a closure in the same function and reads it. No second DB read, no `UnitSwitchRead` change (it is a frozen dataclass in `exchange.py`, outside 261's scope).

`end_of_day_holdings_from_rows` already shifts each `asof` back one day, keeping spot rows only and summing `value_usd` per upper-cased symbol: [VERIFIED: analytics-service/services/unit_switch.py:173-190] `day_values = by_day.setdefault(asof - timedelta(days=1), {})`. So the entry keyed `e` is the END of day `e`, i.e. the row stamped asof `e+1`. For `qty(d-1)` the builder needs the entry keyed `d-1`.

**Missing row rule (precise).** A day is "missing" when it is ABSENT from the normalised list (no spot snapshot at all that day). A day that is present but has no row for the coin is a legitimate zero holding (the coin lead window `COIN_LEAD_TOLERANCE_DAYS = 14` lets coin bills precede the majority, so coin-free mixed days exist) and gives `U_d = 0`. Recommended fail-closed refinement: if `unusable_holdings_rows` counted any skipped spot rows, treat coin-absent-in-a-present-day as missing too, because a skipped unparseable coin row would otherwise read as zero. Build `coin_value_by_eod = {day: values.get(coin, 0.0) for day, values in eod}` in the derive and hand it to the builder; a day absent from that mapping is missing.

**Builder algorithm (prototyped, matches the oracle).**
1. `first_mark` as today. `regime = mixed_from_day is not None and (first_mark is None or first_mark > mixed_from_day)`. Outside the regime nothing below runs and the output is byte-identical to Phase 256 (this is the founder shape: first mark 10-26 precedes the coin).
2. `horizon = first_mark if first_mark is not None else last_usd_day`. The run being rebuilt is the S-anchored run when there is no mark, and the EARLY run (marks anchor) when a first mark falls inside the move. The loop starts at the first mixed day the REBUILT run covers (`mixed_from_day + 1`, but only up to the horizon), not at `mixed_from_day + 1` through S in both cases. Days after `first_mark` belong to `apply_marks`, which replaces them, so a missing row after the first mark does not matter (prototype: dropping the 11-17 row with the first mark on 11-17 still estimated; dropping 11-16 withheld).
3. For each `d` in `(mixed_from_day, horizon]`: `prev = d - 1`; need `coin_value_by_eod[prev]`, `close[prev]`, `close[d]`. A missing close counts as missing (same all-or-nothing rule; the builder never borrows a neighbour close, T-256-10). `U_d = value / close[prev] * (close[d] - close[prev])`.
4. All present: add `U_d` into the P&L dict of that run (`early_pnl` or the full `usd_pnl`), run `combine_realized_and_funding` as today. Record `estimated_days` = the days `(mixed_from_day, horizon]` that have a figure in the final headline, and include the first mark day itself when it is the horizon (its `apply_marks` return uses the estimated base `L(S-1) = (w_S - F_S)/(1 + r_S)`, so it depends on the estimate). Nothing is withheld.
5. Any missing: no estimate for that run; the Phase 256 withholding applies to `(mixed_from_day, horizon]`; set `meta["mixed_days_unvalued"] = True` and `meta["computation_status_hint"] = "complete_with_warnings"` (after `_merge_meta`, which copies `dict(usd_meta)`).
6. R3-04 withholding (non-estimated, first mark inside the move): the cut becomes `<= first_mark` instead of `< first_mark`, so `r_S` is NaN, `apply_marks` rule 4 pins the mark (no usable base: `day_pnl` is `None` for OKX so the `elif start in pnl` arm does not rescue it), and the next mark chains from the pinned level.

**Where the estimate enters `usd_pnl`.** It enters the P&L dict of the rebuilt run only. The S-anchored run also keeps its own mixed days when `first_mark` is None. Do NOT add `U_d` to `usd_pnl` before BOTH runs are built, because the full run's days after `first_mark` are replaced by the marks and must not be perturbed; the prototype added it to the early run only when a mark exists.

**Oracle test (independent invariant).** Written from the scenario, not the builder (the existing `_r2_true_nav` idiom): `nav(d)` = 10,000 at the end of 11-13, +100 stable P&L a day 11-06..11-14, 75 % of the 11-14 NAV bought into BTC at the end of 11-14, BTC at `90000 * 1.0167^(min(max(d,14),19)-14)`; true return `(nav(d) - nav(d-1) - F_d)/nav(d-1)`. Holdings rows in the test are `qty * close` per end of day (so `value/close` recovers `qty` exactly). Assert every day 11-06..11-20 within 1e-12 (prototype worst error 3.5e-16 with no marks, 1.8e-16 with marks from 11-17). Second arm: holdings valued at a snapshot price that differs from the close by a fixed drift, and assert the error is bounded by the independently computed `qty * drift * ...` (this pins the CONTEXT's documented approximation instead of hiding it).

**Reproduced RED figures (HEAD, real builder and real `apply_marks`).**

| Case | Oracle (independent NAV path) | 256 code | Review literal |
|------|-------------------------------|----------|----------------|
| R3-07 no marks, 11-10 | +1.04167 % | +0.97523 % | +0.97530 % vs +1.04167 % |
| R3-04 marks from 11-17, 11-17 | +1.26279 % | +0.00000 % | +0.00000 % vs +1.26242 % |
| R3-05 500 USDT deposit 03:00Z 11-09, first mark 11-08 read 05:30Z next day, 11-06 | +1.08696 % | +1.03093 % | +1.03093 % vs +1.08696 % |
| R3-05, 11-07 | +1.07527 % | +1.02041 % | +1.02041 % |

The R3-05 and R3-04 `+0.00000` literals reproduce exactly. R3-07's and R3-04's true figures differ from the review's in the 4th to 5th decimal because the review fixture also carried its fee bills (the review's throwaway script was not preserved). The plan must assert against the independent oracle (tolerance 1e-9 or tighter), never against the review's literals; the RED condition is robust (exact zero, exact +1.03093). The fixture needs `split.usd_by_day` of 100 on 11-06..11-14, S = 11-20, `mixed_from_day` = 11-14, `anchor_usd = nav(20)`, `anchor_price = close(26)`; the existing helpers `_r2_close/_r2_closes/_r2_true_nav/_r2_build/_r2_marks` in `tests/test_unit_switch_series.py` build the R2 variant (stable P&L through S), which is a different scenario from the review's (P&L only to 11-14); the plan should add the review's variant beside it. [VERIFIED: tests/test_unit_switch_series.py:584-622]

### R3-04 / R3-05 change set

**R3-05.** The builder gains two proposed inputs: `flow_instants: Sequence[FlowInstant] = ()` and the first mark's read time (`usd_marks_read_at: Mapping[str, datetime] | None = None`, or just the first mark's). In the early run, after filtering `flows_usd_side` to `<= first_mark`, append `ExternalFlow(first_mark, moved_in)` where `moved_in = sum(fi.amount if fi.amount_prior_day is None else fi.amount_prior_day for fi in placed_flow_instants(flow_instants, date.fromisoformat(first_mark), read_at))`. This imports the one statement of rule 10, so the early run and `apply_marks` cannot disagree. [VERIFIED: nav_marks_apply.py:292-304]
```
def placed_flow_instants(flow_instants, mark_day, read_at):
    if read_at is None:
        return []
    read_s = read_at.timestamp()
    read_day = (mark_day + timedelta(days=1)).isoformat()
    return [fi for fi in flow_instants if fi.day == read_day and fi.at_ms / 1000.0 <= read_s]
```
The moved amount leaves `first_mark + 1` in `apply_marks` (`flows[md + 1] -= moves_out[md]`); the early run never contains `first_mark + 1`, so nothing else changes there. Prototype: `+1.08696 %` and `+1.07527 %`, equal to the oracle.
Wiring: the OKX derive's instants are `_event_flow_instants`, filled by `ccxt_rows_to_dated_flows(..., instants=_event_flow_instants)` one `FlowInstant` per surviving row, valued exactly as the row enters its day's sum [VERIFIED: ccxt_flows.py:300-301 `instants.append(FlowInstant(int(_row_utc_instant(row.get("timestamp"))), day, row_usd))`], and for OKX the apply is handed the same list (`_apply_instants = _event_flow_instants`, job_worker.py in the final `else` of the apply block). `_book_switched_series` already reads `_stored_marks` (`StoredMark.marked_at` is an ISO string; `_marks_in_series_unit` does `datetime.fromisoformat(mark.marked_at)`), so the `read_at` comes from there.
Edge to test or explicitly record: `first_mark == S` with the moved flow dated `S + 1` (that flow is in `coin_flows` in the builder). The moved amount belongs on S in the USD early run; the coin segment's level at S is rolled back from the live anchor and excludes it. Low risk; add a test and either handle or name it in the SUMMARY.

**SC-2 vs R3-05 (state plainly).** The R3-05 change is NOT scope-gated by the regime: it moves the founder's pre-mark figures if, and only if, a deposit or withdrawal dated the read day (first mark day + 1) was made at or before that first mark's `read_at`. CONTEXT says this is unmeasured for the 10-26 mark. This is the one measurement the planner owes before SC-2 can be claimed: a read-only PROD query (marker query first, MCP) of the first mark's `marked_at` in `api_key_nav_marks` and of that key's flows on the day after the first mark day (the key's `key_inputs` `flows` payload in `allocator_equity_derived`, `kind = key_inputs:<key>`). If such a flow exists, SC-2 as worded ("byte-equal") cannot hold for the pre-mark rows and the coordinator must rule; the R3-05 correction is by definition a change of those figures.

**R3-04.** In the estimated regime nothing is withheld and the first mark day carries the estimate (prototype `+1.26279 %`, equal to the oracle). In the non-estimated regime the first-mark day is withheld (R3-04 as decided). `covered_from` is UNCHANGED by this (`apply_marks` computes it as the day after the last input index day before the first mark, a NaN day included): measured `2026-11-17` on both the 256 code (11-15 and 11-16 withheld) and the fixed variant (11-15 to 11-17 withheld). So R3-04 does not move the `_span_named` / `covered_from` block that Phase 263 SC-3 edits. The existing LOW (withheld NaN days before `covered_from` become interior NaN; the runner breaks the chain there) stays as is and is out of scope.

### SF3-01 change set (persist `mixed_from_day`)

- Write: `_unit_segments_payload(..., mixed_from_day: str | None)` adds `"mixed_from_day": <ISO day>` present-only, in strategy and key mode (one function). Value = the day the derive actually used (below).
- Read: a helper `_stored_mixed_from_day(segments)` that validates `isinstance(str)`, `_UNIT_SEGMENT_DAY_RE.fullmatch`, a real date via `date.fromisoformat`, and `<= last_usd_day`; anything else reads as `None` (never a refusal; an additive field must not void a record). In `_book_switched_series`: `census_first = (read.census.get(switch.coin) or (None,))[0]`; `mixed_from_day = min(d for d in (census_first, stored) if d is not None)` (ISO strings compare correctly) or `None`.
- Why `min` and not "stored when census empty": the census first day moves LATER as the oldest coin bills leave the 93-day window, long before the census empties, so a census-only value would silently shrink the withheld/estimated span night by night. `min(census, stored)` makes the persisted day monotone. [VERIFIED: `OKX_BILLS_REACH_DAYS: int = 93`, services/exchange.py:241]
- No stored value and no census (a Phase 256-era record whose coin bills already aged out): stays `None`, nothing withheld, as today; do not invent a day (record as a limit; the record cannot heal).
- The CR-02 prior arm builds `UnitSwitchRead(..., census={}, ...)` so it reaches this code with an empty census: the stored day is then the only source. Test it through `_aged_bills` (`tests/test_okx_unit_switch_derive.py:447-471` is the neighbouring withheld-days-carried test).
- The persisted day only matters while the USD run is rebuilt (`usd_has_history = coin_base_day == last_usd_day and ...`). Once S itself is older than the bills window the USD side is not rebuilt at all and the old record's `withheld_days` / `estimated_days` are carried by the existing `carried_*` mechanism: carry `estimated_days` the same way (`day < fresh_usd_start`).

### The DQ flag `mixed_days_unvalued`

**Mechanism (verified):** a guard key promotes a row through three loops that all iterate `NAV_TWR_GUARD_KEYS`.
- Derive prestamp: `for _flag in NAV_TWR_GUARD_KEYS: if meta.get(_flag): _prestamp_flags[_flag] = True` [VERIFIED: job_worker.py:13018-13020]. In the switched path `meta = dict(_booked.meta)`.
- CSV runner: `for _flag in NAV_TWR_GUARD_KEYS: if existing_flags.get(_flag): data_quality_flags[_flag] = True; _warned = True` [VERIFIED: analytics_runner.py:2309-2314], which then promotes to `complete_with_warnings`.
- Composite member bridge: the same iteration [VERIFIED: job_worker.py:16516-16525 region, `for _flag in NAV_TWR_GUARD_KEYS:`].
- `transforms._merge_status_meta` carries guard keys from the NAV core by iteration; the builder does not use it, so the builder sets the flag itself.

**Adding `mixed_days_unvalued` to the set moves exactly these (all grep-verified this session):**
1. `analytics-service/services/nav_twr.py`: the tuple [VERIFIED: nav_twr.py:304-316]
   ```
   NAV_TWR_GUARD_KEYS: tuple[str, ...] = (
       "dust_nav_guard",
       ...
       "tiny_base_guard",
   )
   ```
   and the `NavTWRMeta` TypedDict (a pinned subset test requires every guard key to be declared there).
2. `analytics-service/tests/test_nav_twr.py:1485-1497`: the closed-set pin `assert set(NAV_TWR_GUARD_KEYS) == {...}` and `assert len(NAV_TWR_GUARD_KEYS) == 10` (becomes 11, plus the set literal).
3. `analytics-service/services/analytics_runner.py` around lines 180-200 and 403: the `data_quality_flags` TypedDict declares each lifted guard (`tiny_base_guard: bool`); declare `mixed_days_unvalued: bool` (mypy `--strict` refuses an undeclared literal key; the loops use `# type: ignore[literal-required]`).
4. `src/lib/factsheet/headline-basis.test.ts:333-339` only regex-matches the tuple for `"tiny_base_guard"`, so it does not move. No TS file enumerates the Python guard set; `headline-basis.ts` GUARD_FLAGS maps only three reasons and must NOT gain this flag (it is not a chain break).
5. Nothing in `supabase/` enumerates these keys (grep of migrations and tests: no hit).

**Copy surface:** there is none for warning flags today. No TS file names `unrealized_pnl_unreadable`, `flow_coverage_incomplete` or `tiny_base_guard` as user copy (only `headline-basis.ts` for three chain-break reasons). The withheld days remain named by the existing withheld note ("No stored USD value for N days around the move into BTC: ..."). The CONTEXT sentence "saying the earlier USD returns are not adjusted for the coin held during the move" has no existing home; recommend satisfying it with the flag plus a code comment at its definition, and treat any new TS sentence as Open Question 3.

**Key-mode:** guard flags are stamped only on the strategy-mode prestamp (key mode has no `strategy_analytics` row). The key's DQ record of this condition is `key_inputs.unpriced_days` (next section).

### Key mode: withheld days into `unpriced_days` (MEASURED HAZARD)

Change (one line in `_switched_key_usd`): `unpriced = list(coin.unpriced_days)` becomes `sorted({*coin.unpriced_days, *switched.withheld_days})`. `hole_segment_ends(event_days, unpriced)` then returns the last priced event BEFORE the withheld stretch, and the loop that states a terminal skips it because `switched.coin_nav_levels` starts at S: `if levels_to_end.empty or end_close is None: continue  # no level to state; the compose reports the missing one, never a guess`. [VERIFIED: job_worker.py `_switched_key_usd` end of function]

I ran the real key-mode derive harness on the no-marks shape (`_mixed_holdings_rows`, no marks, founder bills) through the real `compose_allocator_equity`, once on the 256 code and once with that one line changed (scratch copy, repo untouched):

| | `key_inputs.unpriced_days` | `segment_terminals` | compose `degrade_reasons` |
|---|---|---|---|
| 256 code | `[]` | `[]` | `[]` (the withheld days are carried at r = 0 and flagged `missing_return_inside_coverage`, a benign "reported, not blocking" flag) |
| withheld days added | the six withheld days | `[]` | `['key_inputs_mismatch']` (BLOCKING; log: "a key has 1 interior unpriced hole(s) but no stored level on 1 of the days before them; it is composed unsplit and the book is untrustworthy") |

So the locked ruling, implemented as written, turns a benign flag into a blocking degrade of the allocator book for any key in the no-marks regime. The level before the hole is exactly the figure the ruling says is unknown, so inventing a terminal is not an option. This is Open Question 2 and needs a coordinator ruling before the plan locks. If the ruling stands as written, the plan needs: the one-line change, a derive-level payload test, a compose-level test (pattern: `tests/test_okx_unit_switch_key_mode.py::TestAMissingCloseWithholdsTheDayByName`, lines 355-419) that pins the observed `key_inputs_mismatch` outcome so it is a decision and not a surprise, and a CHANGELOG `### Notes` line.
In the ESTIMATED regime nothing is withheld, so key mode is unchanged (no unpriced days). `_switched_key_usd.day_pnl` must NOT include `U_d` (it is booked P&L for the key's `dropped_day_pnl`; an estimate is not booked P&L). That is also what keeps the founder shape byte-identical in key mode: with `first_mark <= mixed_from_day` the builder output is unchanged and `_switched_key_usd` is untouched except the union with an empty `withheld_days`.

### Factsheet line (TS)

- `UnitSegmentsView` gains `estimatedDays: string[]`; `parseUnitSegments` reads `raw.estimated_days` exactly like `withheld_days` (`undefined` reads as `[]`, malformed reads the record as absent) using the existing `parseDayList`. [VERIFIED: src/lib/factsheet/unit-segments.ts parse of `withheld_days`]
- New composer `unitSwitchEstimatedNote(sw, days)`: empty when none, else `USD returns on ${m} ${m === 1 ? "day" : "days"} of the move into ${sw.toUnit} are estimated from daily holdings: ${formatUnpricedDays(days)}.` with `sw.fromUnit` and `sw.toUnit` as parameters (no literal unit), days through `formatUnpricedDays` (the app date format). Pluralise `day/days` like the sibling notes.
- Render beside the siblings in `UnitSwitchDisclosure` (src/app/factsheet/[id]/v2/FactsheetView.tsx ~1562-1590): one more `<p className="text-caption text-text-muted" data-testid="factsheet-unit-switch-estimated-note">`. Neutral tone only (UI-SPEC rule 5: same classes as the siblings; an existing test pins `className` equality for every `<p>` and the paragraph count, so update those counts deliberately).
- Test literals that construct `UnitSegmentsView` by hand and fail `tsc` when the field is required: `src/app/factsheet/[id]/v2/TimeSeriesChart.unit-switch.test.tsx:104`, `src/app/factsheet/[id]/v2/FactsheetView.unit-switch-leverage.test.tsx:68`, `src/app/factsheet/[id]/v2/FactsheetView.unit-switch.test.tsx:72-78` (`segmentsWithUnpriced`). Add `estimatedDays: []` to each (or make the field optional with a `?? []` read; required matches `withheldDays`).
- UI-SPEC: Phase 256 has `256-UI-SPEC.md`; the new line is a sibling of existing notes, so no new design contract is needed, but the plan should cite UI-SPEC B and DESIGN.md (CLAUDE.md: read DESIGN.md before visual decisions).

### Anti-Patterns to Avoid
- **Estimating in both runs or beyond the horizon.** The full run's days after the first mark are replaced by `apply_marks`; adding `U_d` there changes nothing visible but breaks the "missing row after the first mark does not matter" property.
- **Reading a missing day as zero** (rejected by the founder: invents a value) and **treating "coin symbol absent from a present day" as missing without the unparseable-row caveat** (that reading is a legitimate zero).
- **Gating R3-05 on the regime.** It is a correctness fix for any first mark with a moved flow.
- **Putting the uid, a plain hash of it, or the key id in the anon-readable column.** Only the keyed digest.
- **Adding a waiver or opt-out to any gate** (`WAIVED_CEILING` is 0 by decision; this phase touches no SQL gate).

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| Which flows a mark moves (rule 10) | A second copy of the read-day / `read_at` comparison | `nav_marks_apply.placed_flow_instants` | One statement of the rule; the apply, the prefetch and now the early run cannot disagree |
| End-of-day coin value per day | A second `allocator_holdings` read or a new shift | `end_of_day_holdings_from_rows` output stashed by the resolver | It already applies the asof-minus-one shift, spot-only filter and per-symbol sum |
| Keyed digest | A custom hash construction | stdlib `hmac.new(..., hashlib.sha256)` + `hmac.compare_digest` | The `rate_limit.py` precedent; never an unkeyed hash of a 17-digit uid |
| Day-list parsing and copy | A new parser | `parseDayList`, `formatUnpricedDays` | The R3-06 pattern; keeps one date format |
| Independent NAV oracle | Re-running the builder | the scenario NAV path restated in the test (`_r2_true_nav` idiom) | Rule 9: a gate that can fail when the money math changes |

**Key insight:** every piece of this phase already has a single owner (rule 10, the holdings normaliser, the binding digest, the day parser); the work is passing their outputs into the pure builder and persisting two more additive fields, not building new machinery.

## Runtime State Inventory

Not a rename or migration phase, but the record is persisted state, so each category is answered:

| Category | Items Found | Action Required |
|----------|-------------|------------------|
| Stored data | `strategy_analytics.unit_segments` (3 switched strategies on PROD per CONTEXT) and key `key_inputs.unit_segments` carry `key_binding` only. The first post-ship derive matches on `key_binding`, then rewrites both bindings plus `mixed_from_day` | Code edit only (additive fields). No data migration, no backfill. The CONTEXT's PROD reading says no re-point exists, so no record is orphaned |
| Live service config | None. No external service holds these field names | None (verified: grep of `src/` and `supabase/` for `key_binding` finds only `supabase/tests/test_strategy_analytics_unit_segments.sql` mentioning the column, whose CHECK is `unit_segments IS NULL OR jsonb_typeof(unit_segments) = 'object'`) |
| OS-registered state | None | None |
| Secrets / env vars | `INTERNAL_API_TOKEN` becomes a binding input. Rotation un-binds `account_binding` only (the recorded limit); `key_binding` is unaffected | None to change; document the limit in CHANGELOG `### Notes` |
| Build artifacts | None | None |

## Common Pitfalls

### Pitfall 1: existing Phase 256 tests that pin "withheld with no marks" flip once the derive wires holdings
**What goes wrong:** `tests/test_okx_unit_switch_derive.py` `TestAMixedAccountIsNotBookedAsCoinFromItsFirstBuy` (lines 204-241) and the CR-02 test at lines 447-471 run the no-marks shape with `_mixed_holdings_rows(cal)`, which holds a row for every end-of-day -14..-9. After 261 those runs ESTIMATE, so `assert cal.day(back) not in usd_days`, `in withheld_days`, `marks_covered_from == cal.day(13)` and `cal.day(12) not in rows` go RED for the right reason.
**How to avoid:** the plan owns updating them in the same task as the wiring: keep the withheld coverage by dropping one holdings row (the all-or-nothing arm) and add the estimated twins. The builder-level tests in `tests/test_unit_switch_series.py` (lines 640-668) stay valid unchanged because the builder's new inputs default to "no holdings given" (no estimate). Record these edits in the SUMMARY as deliberate, not as weakened gates.

### Pitfall 2: SC-2 "unit_segments byte-equal" versus the new additive fields
**What goes wrong:** the founder's record gains `mixed_from_day` (and `account_binding` when stamped and the secret is set), so the whole object is not byte-equal.
**How to avoid:** define the regression arm as: `csv_daily_returns` rows byte-equal, `segments[*].returns`, `unpriced_days`, `withheld_days` byte-equal, `estimated_days` absent (present-only), and the record equal after removing exactly `mixed_from_day` and `account_binding`. Pin literals captured on the 256 code for the measured shape (marks from before the coin, S = 11-20, mixed_from 11-14), not a re-run of the new code. Neuter (drop the regime gate) and show the arm RED.

### Pitfall 3: the blocking compose degrade (Open Question 2)
See "Key mode". Do not discover it in review.

### Pitfall 4: a record that matches no binding is silent today
Beyond the bills window it ends in `unit_segments: null` with no refusal. Add the named WARNING (closed token, funding label, no digest or id).

### Pitfall 5: `INTERNAL_API_TOKEN` read at import time
Read it inside the function (the `rate_limit.py` precedent), so tests that `monkeypatch.setenv` work and the standalone `main_worker` path degrades to the key binding instead of raising.

### Pitfall 6: the holdings snapshot is not the close
Holdings are taken around 01:00Z on the asof day and valued at that price, so `qty = value/close_{d-1}` is off by the coin's move between the close and the snapshot. This is the founder-accepted approximation (CONTEXT); the code comment and the second oracle arm record it.

### Pitfall 7: parallel-agent and shared-file collisions
`job_worker.py` is 20,966 lines and three phases touch it. Keep 261's edits to the symbols listed in "Write scope". Use explicit `git add` paths.

## Code Examples

### The account binding (proposed)
```python
# Source: modelled on services/rate_limit.py (hmac.new(secret.encode("utf-8"), ..., hashlib.sha256))
def _account_binding(venue_account_id: object, scope: str) -> str | None:
    secret = os.getenv("INTERNAL_API_TOKEN")
    if not secret or not isinstance(venue_account_id, str) or not venue_account_id.strip():
        return None
    msg = f"unit_segments.account_binding.v1:{scope}:{venue_account_id.strip()}"
    return hmac.new(secret.encode("utf-8"), msg.encode("utf-8"), hashlib.sha256).hexdigest()
```

### The estimate loop (prototype shape, matched the oracle)
```python
# Proposed, inside build_switched_series, before the rebuilt run is combined.
regime = mixed_from_day is not None and (first_mark is None or first_mark > mixed_from_day)
estimate: dict[str, float] | None = None
if regime:
    horizon = first_mark if first_mark is not None else last_usd_day
    est: dict[str, float] = {}
    day = date.fromisoformat(mixed_from_day) + timedelta(days=1)
    ok = coin_value_by_eod is not None
    while ok and day <= date.fromisoformat(horizon):
        prev = (day - timedelta(days=1)).isoformat()
        value, c0, c1 = (coin_value_by_eod or {}).get(prev), close_by_day.get(prev), close_by_day.get(day.isoformat())
        if value is None or c0 is None or c1 is None:
            ok = False
        else:
            est[day.isoformat()] = value / c0 * (c1 - c0)   # U_d = qty(d-1) * (close_d - close_{d-1})
        day += timedelta(days=1)
    estimate = est if ok else None
```
The withhold branch then runs only `if mixed_from_day is not None and not estimate`, with the cut `<= first_mark` when `first_mark > mixed_from_day` and `< first_mark` otherwise.

### Early-run flow placement (R3-05)
```python
placed = placed_flow_instants(flow_instants, date.fromisoformat(first_mark), first_mark_read_at)
moved_in = sum((fi.amount if fi.amount_prior_day is None else fi.amount_prior_day) for fi in placed)
early_flows = [f for f in flows_usd_side if str(f[0])[:10] <= first_mark]
if moved_in:
    early_flows.append(ExternalFlow(first_mark, float(moved_in)))
```

## State of the Art

| Old Approach | Current Approach | When Changed | Impact |
|--------------|------------------|--------------|--------|
| Early run anchored at the first mark's wallet, flows by their own day | Early run counts the flow rule 10 moves into the mark ON the mark day | Phase 261 | Pre-mark USD returns stop carrying the flow as phantom level |
| Mixed days always withheld without a mark | Estimated from stored holdings when every mixed day has a row, withheld plus warned otherwise | Phase 261 (founder: "Estimate from holdings") | A key added after its owner started moving into the coin gets true-looking early returns, named as estimated |
| Record bound to the key only | Bound to the key OR the exchange account | Phase 261 | A same-account re-point keeps its switch |

**Deprecated/outdated:** nothing is removed; `key_binding` stays.

## Overlap with Phases 263 and 259

- **263** has only CONTEXT and DISCUSSION-LOG commits so far (its branch has no code diff), so I read its CONTEXT. It edits: `_reconstruct_ccxt_member` (job_worker.py ~14989), `run_stitch_composite_job` / `_reconcile_full_delete` (~16433), the OKX covered_from / `_span_named` block (~12672-12689), the early mark write helpers, and Deribit/sFOX/MT5 mark writes; SC-1 is a PROD data write into key-mode rows and key `unit_segments`. [VERIFIED: grep of job_worker.py line numbers; 263-CONTEXT read via `git show`]
- **261's write scope** (different hunks of the same file): `_switched_key_usd` (~5981-6120), `_carry_older_points`/`_key_binding`/`_unit_segments_payload` (~6340-6490), `_read_stored_unit_segments` and `_resolve_unit_switch` (~6896-7035), `_book_switched_series` (~10902-11075), the two `_unit_segments_payload(` call sites (~12107 and ~13099). It does not touch `_reconstruct_ccxt_member`, `_reconcile_full_delete`, the `_span_named` block, any mark writer, `okx_archive_*.py`, or `exchange.py`.
- **Real couplings:** (a) 263 SC-1 writes unit-segment points into key `key_inputs` payloads on PROD; 261's `_unit_segments_payload` rewrites that payload nightly, carrying older points through `_carry_older_points`. No code conflict; 263's durability check "after the next nightly derive" is a runtime interaction, not a merge conflict. (b) Both change `job_worker.py`, so rebase and re-run `tests/test_okx_unit_switch_*.py` and `tests/test_okx_reach_guard.py` after whichever merges second.
- **259** shipped its archive read through plan 10 already on this branch's base (HEAD commit v0.133.129.0). Its files (`okx_archive_fills.py`, `okx_archive_job.py`) are outside 261's write scope. Overlap: none expected.

## Assumptions Log

| # | Claim | Section | Risk if Wrong |
|---|-------|---------|---------------|
| A1 | `INTERNAL_API_TOKEN` (not `KEK`, not `SERVICE_KEY`) is the "existing server-side secret" the coordinator meant | R3-02 | Costly to reverse (changing the secret or digest un-binds every stored record). `INTERNAL_API_TOKEN` is the CONTEXT's named precedent and is shared with the Vercel side; `KEK` is worker-only but is the credential-encryption root. Confirm before execute |
| A2 | The usual re-point flow ends with a stamped new key before the next derive | R3-02 | If not, the new key matches on the key binding only and the switch is lost/refused exactly as in Phase 256 (Open Question 1) |
| A3 | The sentence "saying the earlier USD returns are not adjusted..." is satisfied by the flag plus a code comment; no new TS copy | DQ flag | If the founder wants viewer copy for the warning, an extra TS line and payload plumbing is needed (Open Question 3) |
| A4 | A present-but-coin-free holdings day is a zero holding (not a missing day) | R3-07 | If a skipped unparseable row hides a real coin value, the estimate reads zero for that day; mitigated by the fail-closed refinement when `unusable_holdings_rows` is non-zero |
| A5 | OKX `account/config` `uid` is the same for every API key created on one OKX (sub)account | R3-02 | OKX docs describe `uid` as "Account ID of current request" and `mainUid` as the main account; a key on a sub-account has a different `uid` from the main. Consulted OKX API v5 docs (see Sources); the code already stores `uid` (`venue_account_id_from`) |
| A6 | PROD has no flow dated the read day before the first mark's read for the founder key (SC-2) | R3-05 | Then SC-2 byte-equality is false for pre-mark rows; owed as a read-only measurement (not run here: this research did not touch PROD) |

## Open Questions (RESOLVED)

All four resolved 2026-12-01; see 261-CONTEXT.md. Q1 RESOLVED: keep the key-binding-only fallback plus a named WARNING (CONTEXT Decided autonomously [R3-02]; plan 261-04), no live uid read. Q2 RESOLVED: RE-RULED, key mode stays as Phase 256 in the no-estimate fallback (CONTEXT R3-07; plan 261-06). Q3 RESOLVED: no new warning copy (CONTEXT [R3-07]). Q4 RESOLVED: fail closed on unparseable holdings rows (CONTEXT [R3-07]; plan 261-06).

1. **A replacement key not yet stamped with `venue_account_id` (blocks plan lock until the coordinator rules, though the CONTEXT already locks the fallback).**
   - What we know: connect routes stamp at insert and refuse a same-owner live duplicate; an unstamped key is marked as sharing and stamped on a later poll; the derive then sees `venue_account_id` NULL, so only the key binding is computable.
   - What's unclear: whether the ApiKeyManager re-point path can add the new key while the old one is live (so the new key stays unstamped until the old is deleted and a poll runs), and the order of the daily poll against the nightly derive.
   - Recommendation: keep the locked behaviour; add test arm 4 (record present, `venue_account_id=None`), the named WARNING, and a CHANGELOG note that, beyond the bills window, a derive that runs before the stamp ends in `unit_segments: null`. Ask the coordinator whether to also read the live uid in the derive (one `private_get_account_config` call, the `read_venue_account_id` helper exists) when the stored key row is unstamped; that is a design change to a locked decision, so not assumed here.
2. **Key mode: naming the withheld days blocks the compose (needs a coordinator ruling before the plan locks).**
   - What we know: measured above: baseline `degrade_reasons == []`; with the withheld days in `unpriced_days`, `['key_inputs_mismatch']` (blocking) because no level exists for the day before the hole.
   - What's unclear: whether the founder wants a blocking degrade for the no-marks regime ("name them" at that cost) or the existing benign flag.
   - Recommendation: implement as ruled only if the coordinator confirms the blocking outcome is intended; otherwise leave `_switched_key_usd` unchanged in key mode and let `mixed_days_unvalued` (strategy mode) plus the existing flag carry the disclosure. Do not invent a segment terminal.
3. **Viewer copy for the `mixed_days_unvalued` warning.**
   - What we know: no warning flag has TS copy; the withheld note already names the days.
   - Recommendation: no new copy (A3); raise only if the founder asks.
4. **Coin-absent-in-a-present-day when some holdings rows were skipped as unparseable.**
   - Recommendation: treat as missing (fail closed) whenever `unusable_holdings_rows` reports any skipped spot row.

## Environment Availability

| Dependency | Required By | Available | Version | Fallback |
|------------|------------|-----------|---------|----------|
| `python3` | pytest, mypy | yes | 3.14.3 locally (CI 3.12) | none needed; run exactly `python3`, not `python` |
| pandas | builder and tests | yes | 3.0.1 | none |
| mypy | the CI type gate | yes | 2.0.0 (local; not run in this research, CI's version is pinned in `requirements-dev.txt`) | none |
| node / npx (vitest, tsc, lint) | the TS line and its tests | not probed (no TS edit made in research) | CI uses Node 22 | none |
| PROD / TEST databases | only the SC-2 flow measurement | not used | — | the measurement is a read-only MCP query owed by the planner |

**Missing dependencies with no fallback:** none.

## Validation Architecture

### Test Framework
| Property | Value |
|----------|-------|
| Framework | pytest (asyncio_mode = auto) for `analytics-service`; vitest for the TS line; mypy `--strict`; ESLint and `tsx scripts/check-planning-hygiene.ts` via `npm run lint` |
| Config file | `analytics-service/pytest.ini` (`testpaths = tests`, `pythonpath = .`, `asyncio_mode = auto`), `analytics-service/pyproject.toml` (mypy), `vitest.config.ts` |
| Quick run command | `cd analytics-service && python3 -m pytest tests/test_unit_switch_series.py tests/test_unit_switch_edges.py -q -p no:cacheprovider` (baseline 34 passed in 17.7 s before the new file) |
| Full suite command | `cd analytics-service && python3 -m pytest tests/test_unit_switch.py tests/test_unit_switch_series.py tests/test_unit_switch_edges.py tests/test_okx_unit_switch_derive.py tests/test_okx_unit_switch_key_mode.py tests/test_okx_unit_switch_readers.py tests/test_okx_unit_switch_fetch.py tests/test_okx_unit_switch_edges.py tests/test_nav_twr.py tests/test_okx_reach_guard.py -q -p no:cacheprovider` (baseline: 178 passed in 29 s for the five existing OKX files) |

### Phase Success Criteria → Test Map
| Criterion | Behavior | Test Type | Automated Command | File Exists? |
|-----------|----------|-----------|-------------------|-------------|
| SC-1 R3-02 | same-account re-point inside the window keeps the switch (RED on 256: `ambiguous_boundary`) | derive | `python3 -m pytest tests/test_okx_unit_switch_edges.py -k "repoint_inside" -q` | ❌ Wave 0 |
| SC-1 R3-02 | same-account re-point beyond the window keeps the switch (RED: `unit_segments` None) | derive | `... -k "repoint_beyond"` | ❌ Wave 0 |
| SC-1 R3-02 | different account derives from scratch; unstamped key or no secret = key binding only; record has no uid | derive | `... -k "other_account or unstamped or no_uid"` | ❌ Wave 0 |
| SC-1 R3-04 | first mark on a mixed day: estimated regime equals the oracle; non-estimated regime withholds the mark day and the next mark chains | builder + `apply_marks` | `python3 -m pytest tests/test_unit_switch_edges.py -k "first_mark_on_a_mixed_day" -q` | ❌ Wave 0 |
| SC-1 R3-05 | deposit before the first mark's read: pre-mark returns equal the oracle (RED +1.03093 vs +1.08696) | builder; derive twin with `deposits=` | `... -k "deposit_before_first_mark"` | ❌ Wave 0 |
| SC-1 R3-07 | no mark before the coin: estimate equals oracle to 1e-12 (RED +0.97523 vs +1.04167); a missing holdings day withholds all mixed days of that run and sets `mixed_days_unvalued`; estimated days never in `withheld_days`; snapshot-drift arm bounded | builder | `... -k "estimate or unvalued"` | ❌ Wave 0 |
| SC-1 R3-07 | key mode: `unpriced_days` gains the withheld days; pinned compose outcome (per Open Question 2) | key-mode derive + compose | `python3 -m pytest tests/test_okx_unit_switch_edges.py -k "key_mode" -q` | ❌ Wave 0 |
| SC-1 SF3-01 | mixed days stay withheld/estimated after the census empties or ages (stored `mixed_from_day`), `min(census, stored)` monotone; malformed stored day reads as None | derive | `... -k "mixed_from_day"` | ❌ Wave 0 |
| SC-1 flag | `mixed_days_unvalued` in `NAV_TWR_GUARD_KEYS` and `NavTWRMeta`, promotes `complete_with_warnings` through prestamp and runner | unit + derive | `python3 -m pytest tests/test_nav_twr.py -k guard_keys -q` and `... tests/test_okx_unit_switch_edges.py -k flag` | pin edit in `tests/test_nav_twr.py:1485-1497`; arms ❌ Wave 0 |
| SC-1 TS line | `estimated_days` parse (absent = none, malformed = record absent), note text agrees with count and unit, renders beside siblings | vitest | `npx vitest run src/lib/factsheet/unit-segments.test.ts "src/app/factsheet/[id]/v2/FactsheetView.unit-switch.test.tsx"` | extend existing files |
| SC-2 | founder shape unchanged: headline rows, segment returns, `unpriced_days`, `withheld_days` byte-equal to literals captured on the 256 code; `estimated_days` absent; record equal minus `mixed_from_day`/`account_binding`; key-mode `day_pnl` equal | builder + derive (strategy and key) | `python3 -m pytest tests/test_unit_switch_edges.py tests/test_okx_unit_switch_edges.py -k "founder_shape" -q` | ❌ Wave 0 |
| SC-3 PROOF-01 | each gate RED on the 256 code or a neutered copy (named arm first), restored from a byte backup (`cp` back, `cmp` silent), GREEN, pasted verbatim in the SUMMARY | procedure | per-gate neuter commands in each plan | — |

### Sampling Rate
- **Per task commit:** `cd analytics-service && python3 -m pytest tests/test_unit_switch_series.py tests/test_unit_switch_edges.py -q -p no:cacheprovider` (builder tasks) or the single new derive file with `-k` (wiring tasks)
- **Per wave merge:** the full suite command above plus `cd analytics-service && python3 -m mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py` (the exact CI command, `ci.yml` "Type gate - mypy strict over the running-service surface")
- **Phase gate:** full suite green; vitest files above green; `npm run typecheck` and `npm run lint` green (the lint script includes `tsx scripts/check-planning-hygiene.ts`; adding plan rows to ROADMAP must keep rules 6d, 6e and 7 green); then the CI `python` job runs `pytest -n auto --dist loadgroup --cov=services --cov=routers --cov=main_worker --cov-report=term-missing --cov-fail-under=80`

### Wave 0 Gaps
- [ ] `analytics-service/tests/test_unit_switch_edges.py` (proposed): oracle helpers for the review's variant (P&L only to 11-14), R3-04/05/07 arms, regime-gate and founder-shape arms
- [ ] `analytics-service/tests/test_okx_unit_switch_edges.py` (proposed): derive arms; needs the harness extension (`key_id`, `venue_account_id` parameters in `tests/fixtures/okx_unit_switch_derive_harness.py`, which is shared: edit it additively, defaults unchanged, and re-run the 178 existing tests)
- [ ] Update the pins that flip (Pitfall 1) in `tests/test_okx_unit_switch_derive.py` and `tests/test_nav_twr.py:1485-1497`
- [ ] TS: `estimatedDays: []` in the three test literals; new cases in `unit-segments.test.ts` and `FactsheetView.unit-switch.test.tsx`
- [ ] CI-side obligations: CHANGELOG entry (every ship; this repo's own mechanism: `git log <base>..HEAD`, group by theme, `### Added/Changed/Fixed/Notes`), `VERSION` and `package.json` byte-equal bump, no skip-trailer token anywhere in a commit message or PR body, and no `.planning` change on the ship branch (ship-planning guard in the founder's memory)
- Censuses that a NEW test file moves: none found in this research (no test-file count pin for `analytics-service/tests`; the SQL census rules do not apply, no `supabase/tests` file is added). Re-grep before ship, per the repo rule "A new supabase/tests file or arm moves several censuses": this phase adds none.

## Security Domain

`security_enforcement` is absent from `.planning/config.json` (treated as enabled).

### Applicable ASVS Categories

| ASVS Category | Applies | Standard Control |
|---------------|---------|-----------------|
| V2 Authentication | no | — |
| V3 Session Management | no | — |
| V4 Access Control | yes (data exposure on an anon-readable column) | the column carries only a keyed digest; `strategy_analytics` stays anon-readable for published strategies, so the uid must never be stored raw [VERIFIED: 256-REVIEW R3-01] |
| V5 Input Validation | yes | the stored record is worker-written JSONB read back: validate `mixed_from_day` with `_UNIT_SEGMENT_DAY_RE` and `date.fromisoformat`, ignore malformed additive fields; TS `parseUnitSegments` stays strict |
| V6 Cryptography | yes | stdlib `hmac`/`hashlib` HMAC-SHA256, `hmac.compare_digest`, a fixed domain-separation prefix; never an unkeyed hash of a numeric uid; never hand-rolled |
| V8 Data Protection | yes | log only closed tokens, funding label, no digest, uid or secret |

### Known Threat Patterns for this stack

| Pattern | STRIDE | Standard Mitigation |
|---------|--------|---------------------|
| Brute-forcing a ~17-digit OKX uid from an anon-readable column | Information disclosure | HMAC under a server secret (not a plain hash); the CONTEXT's rejected option B |
| Correlating one account across strategies via the column | Information disclosure | scope in the message so the digest differs per strategy |
| A different all-coin account inheriting the old S after a re-point | Tampering / spoofing of history | match requires the same account digest; different uid derives from scratch (R2-05) |
| Secret rotation un-binding records | Denial of service (a refused or lost switch) | recorded limit; the key binding still matches without a re-point |
| Forged or malformed stored `estimated_days` / `mixed_from_day` | Tampering | strict parse, malformed reads as absent (TS: record absent, matching `withheld_days`) |
| Venue text in logs or return values | Information disclosure | closed tokens only (the module's existing T-256-01 rule) |

## Sources

### Primary (HIGH confidence)
- Code read this session, in this repository: `analytics-service/services/unit_switch_series.py`, `unit_switch.py`, `job_worker.py` (symbols above), `nav_marks_apply.py`, `nav_marks.py`, `external_flows.py`, `ccxt_flows.py`, `account_identity.py`, `rate_limit.py`, `encryption.py`, `allocator_equity_compose.py`, `nav_twr.py`, `transforms.py`, `analytics_runner.py`, `main.py`; `src/lib/factsheet/unit-segments.ts` and its tests, `FactsheetView.tsx`; tests and the derive harness; `supabase/migrations/20260812083206_api_keys_venue_account_id.sql`, `20261127200000_strategy_analytics_unit_segments.sql`; `.github/workflows/ci.yml` (mypy and pytest steps).
- `256-REVIEW.md` round 3, `256-CONTEXT.md`, `261-CONTEXT.md`, ROADMAP Phase 261, 262, 263 sections; `263-CONTEXT.md` via `git show`.
- Executed this session: pytest baselines (34 and 178 passed), the three RED reproductions through the real builder and `apply_marks`, the scratch prototype of all three fixes against the oracle, and the key-mode derive plus `compose_allocator_equity` probe (no repository edits; scratch only).

### Secondary (MEDIUM confidence)
- OKX API v5 documentation, https://www.okx.com/docs-v5/en/ ("Get account configuration", `GET /api/v5/account/config`): `uid` is "Account ID of current request."; `mainUid` is "Main Account ID of current request." and "The current request account is main account if uid = mainUid." / "sub-account if uid != mainUid." Fetched through a summarising tool, not read line by line. The bills archive window (the code's `OKX_BILLS_REACH_DAYS = 93`, "last 3 months") is already answered by the code; third-party SDK docs agree (7-day bills, 3-month archive) but were not needed. OKX has no in-place key rotation per the 256 review ("`rotate-secret` is MT5-only"); not re-verified against the docs.

### Tertiary (LOW confidence)
- None used for a recommendation.

## Metadata

**Confidence breakdown:**
- Standard stack: HIGH (no new package; stdlib precedent read in `rate_limit.py`)
- Architecture and money math: HIGH (prototype vs independent oracle, 1e-15)
- Key-mode compose consequence: HIGH as a measurement, MEDIUM as to what the founder wants (Open Question 2)
- Account-binding operational timing: MEDIUM (stamp/poll order not measured; Open Question 1)
- Pitfalls: HIGH for the test flips (read the asserts), MEDIUM for the first_mark == S edge (reasoned, not run)

**Research date:** 2026-12-01
**Valid until:** about 2026-12-15 (job_worker.py is edited by Phases 259 and 263 in parallel; re-grep the symbol line numbers before writing PLAN anchors, and cite by symbol)
