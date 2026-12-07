---
phase: 261-unitswitchedges
reviewed: 2026-12-01T13:51:17Z
depth: standard
files_reviewed: 23
files_reviewed_list:
  - analytics-service/services/analytics_runner.py
  - analytics-service/services/job_worker.py
  - analytics-service/services/nav_twr.py
  - analytics-service/services/unit_switch_series.py
  - analytics-service/tests/fixtures/okx_unit_switch_derive_harness.py
  - analytics-service/tests/test_mixed_days_unvalued_flag.py
  - analytics-service/tests/test_nav_twr.py
  - analytics-service/tests/test_okx_unit_switch_derive.py
  - analytics-service/tests/test_okx_unit_switch_edges.py
  - analytics-service/tests/test_tiny_base_realized.py
  - analytics-service/tests/test_unit_switch_edges.py
  - analytics-service/tests/test_unit_switch_founder_pin.py
  - analytics-service/tests/test_unit_switch_series.py
  - src/app/factsheet/[token]/page.cache-isolation.test.tsx
  - src/app/factsheet/[id]/v2/FactsheetView.tsx
  - src/app/factsheet/[id]/v2/FactsheetView.unit-switch-leverage.test.tsx
  - src/app/factsheet/[id]/v2/FactsheetView.unit-switch.test.tsx
  - src/app/factsheet/[id]/v2/TimeSeriesChart.unit-switch.test.tsx
  - src/app/factsheet/[id]/v2/page.public-cache-key.test.tsx
  - src/app/factsheet/[id]/v2/page.tsx
  - src/lib/factsheet/fetch-and-build-payload.ts
  - src/lib/factsheet/unit-segments.test.ts
  - src/lib/factsheet/unit-segments.ts
findings:
  critical: 2
  warning: 2
  info: 9
  total: 13
  necessity: 3
status: clean
---

# Phase 261: Code Review Report

**Reviewed:** 2026-12-01T13:51:17Z, at head `2947158b8`
**Depth:** standard
**Files Reviewed:** 23
**Status:** issues_found

**Scope:** `git diff 90f5c9ce..2947158b8 -- . ':!.planning'`. The diff was read against the locked decisions in
`261-CONTEXT.md` and the Round 3 defects in `256-REVIEW.md`: R3-02, R3-04, R3-05, R3-07 and SF3-01.

**Severity mapping:** HIGH counts as `critical` in the frontmatter and MEDIUM counts as `warning`. LOW and INFO
count as `info` and appear only under "Recorded only". Each finding is marked EXECUTED or TRACED:

- **EXECUTED:** the real code was run, either the phase's own tests or throwaway scripts outside the repo. No
  source was edited.
- **TRACED:** the control flow was read at the cited symbols.

## Summary

The core money math is sound for the inputs it is designed for. Each item carries its own evidence tag.

- **R3-07 estimate (EXECUTED).** On the 256 round-3 fixture, every USD day equals the true NAV return.
- **Run starting inside the mixed span (EXECUTED).** A scratch probe started the run's first record on 11-17,
  with mixed days from 11-14. Every emitted day is exact.
  - The span is taken from the run's index. `gap_fill_daily_returns` makes that index dense from the first
    record to the horizon (TRACED).
  - A mixed day missing from the index is therefore always older than the run's first day. The roll-back never
    passes through it, so it needs no move.
- **All-or-nothing rule (EXECUTED by the phase's tests).** It holds for a missing day, a missing close and an
  unparseable row. It does NOT hold for the poller's price-gap row: see CR-02.
- **Regime gate (TRACED).** The gate is `first_mark is None or first_mark > mixed_from_day`. That matches
  CONTEXT's "no mark on or before mixed_from_day".
- **R3-05.**
  - **EXECUTED by the phase's builder tests.** The early run's moved flow uses the same `placed_flow_instants`
    and the same `amount_prior_day`-else-`amount` rule as `apply_marks` rule 10.
  - **TRACED at the derive.** OKX takes the final `else` arm of the apply block in both modes, which assigns
    `_apply_instants = _event_flow_instants` (`job_worker.py` near line 11716). The key-mode writer-basis arm
    near line 11550 is `WRITER_BASIS_VENUES` only, so OKX never takes it.
  - **TRACED.** A non-allocated OKX strategy applies `_marks_to_apply = _stored_marks`, the same
    `read_key_marks` set the builder reads. Both sides parse `marked_at` with `datetime.fromisoformat`.
- **R3-02 binding.**
  - **EXECUTED by the phase's tests.** It is an HMAC-SHA256 under `INTERNAL_API_TOKEN`, with a domain prefix,
    and the scope is inside the message. Without the secret, or with an unstamped key, it falls back to the key
    binding, as decided.
  - **TRACED.** The compare is constant-time (`hmac.compare_digest`). `api_keys` is loaded with `select("*")`
    (`_load_strategy_and_key`), so `venue_account_id` reaches `ctx.key_row`. The OKX id is the per-account
    `data[0].uid`, not `mainUid` (`account_identity.venue_account_id_from`).
  - **TRACED.** No uid, key id, digest or secret appears in the new log lines.
- **SF3-01 (EXECUTED by the phase's tests).** The derive uses min(census day, stored day). It falls back to the
  stored day when the census is empty, and a malformed stored day reads as None.
- **Key-mode fallback.** `_switched_key_usd` has no hunk in the diff (TRACED). Two tests run the real
  `compose_allocator_equity` (EXECUTED):
  - the fallback test asserts there is no `key_inputs_mismatch`;
  - the estimated-regime test asserts `degrade_reasons == []`.
- **SC-2 founder pins.** They pass (EXECUTED). From reading the test module (TRACED), they compare against
  literals captured on the merge-base code. They strip only the two additive keys and require `estimated_days`
  to be absent. The PROOF-01 neuters recorded in the plan SUMMARYs were not re-run for this review.

**What is wrong:**

1. **CR-01:** a new test is deterministically RED once the whole suite is collected, which is how CI's `python`
   job runs. The same cause means production redacts the closed token the CONTEXT decision says the warning
   carries.
2. **CR-02:** the estimate reads the poller's named price-gap row as a real zero holding. It then publishes a
   0.00 % move as an "estimated" return, with no flag. This is invented data.
3. **WR-01:** the CONTEXT premise that holdings are 01:00Z snapshots does not hold. Any later poll on the same UTC
   day overwrites that day's row: a manual sync, a retry, or the first poll at connect.
4. **WR-02:** for the population R3-07 was raised for, the estimate cannot run when the key's holdings and marks
   start together. That population is a key connected after its owner began moving into the coin. Only the
   fallback ships for it.
   - This is a goal gap in the decision's premise. CONTEXT calls the missing holdings day "rare", and for this
     population it is not.
   - It needs a coordinator or founder call, not a fixer.

**Tests run (EXECUTED), from `analytics-service/`:**

- **Phase modules plus their neighbours:** 330 passed. The neighbours are `test_unit_switch_series`,
  `test_okx_unit_switch_derive`, `test_nav_twr` and `test_tiny_base_realized`.
- **`tests/test_okx*.py` + `tests/test_nav_marks*.py` + `tests/test_allocator_equity_compose*.py`:** 1 failed,
  2002 passed. The failure is CR-01.
- **`pytest tests -k test_repoint_unbound_record_logs`:** 1 failed. This run collects the full suite, as CI does.
- **Vitest `unit-segments.test.ts` + `FactsheetView.unit-switch.test.tsx`:** 85 passed.
- **Full analytics suite, run serially (`pytest tests`):** 20 failed, 18248 passed, 104 skipped, 2 xfailed.
  - **This phase's failure:** one, CR-01's test.
  - **The other 19, all outside the phase diff:**
    - `tests/test_metrics.py` (17) and `tests/test_qstats_gate.py` (1): this machine has quantstats 0.0.81, and
      the repo pins 0.0.86.
    - `tests/test_xdist_group_is_real.py` (1): xdist is not installed here.
  - None of the 19 touches a file this phase changed. CI, with its pinned environment, should not see them.

**Necessity** was assessed with `necessity-review.md`. Three items are in "Recorded only".

## Critical Issues

### CR-01 (HIGH): The unbound-record warning's `token=` key is redacted by the production log scrubber, so the closed token never reaches the log and the new test is RED under full-suite collection

**Evidence:** EXECUTED.

**Where:**

- `analytics-service/services/job_worker.py`: the two `logger.warning` calls in `_read_stored_unit_segments`.
  Their format strings are `"(token=%s, mode=key)"` and `"(token=%s, mode=strategy, label=%s)"`.
- `analytics-service/services/redact.py`: `_FREEFORM_KEY_ALTERNATES` includes `(?:[a-z0-9]+[-_])?token`.
- `analytics-service/services/logging_config.py`: `_scrub_rendered_in_place`, installed by `configure_logging()`.
- `analytics-service/tests/test_okx_unit_switch_edges.py`:
  `test_repoint_unbound_record_logs_a_named_warning_without_ids`.

**Issue:** `configure_logging()` installs a LogRecord factory. The factory renders each line and redacts the value
after any denylisted key. `token` is one of those keys.

- **In production.** `main_worker.py`, the process that runs the derive, configures logging at import, as
  `main.py` does. The line is therefore emitted as
  `stored unit_segments matches neither binding (token: [REDACTED] mode=strategy, label=…)`.
  - The closed token `unit_segments_unbound` is gone.
  - The CONTEXT decision required "a named WARNING log line (closed token and funding label only …)". The prose
    still marks the line, but the token, the one machine-greppable part, is never emitted.
- **In tests.** `tests/test_okx_archive_job.py`, `tests/test_ops_staleness_parity.py` and
  `tests/test_structlog_frozen_proxy.py` all `import main_worker` at module top level, and
  `test_derive_silent_failure_f1_f4_f7.py` imports from it. Collecting any of them runs `configure_logging()`.
  - CI runs `pytest -n auto --dist loadgroup …` (`.github/workflows/ci.yml`, the `python` job). Every xdist
    worker collects every module before it runs a test, so the factory is installed before this test runs.
  - The test then finds no line containing `unit_segments_unbound` and fails with
    `ValueError: not enough values to unpack (expected 1, got 0)`.
  - Reproduced: `pytest tests -k test_repoint_unbound_record_logs` fails (1 failed, 18373 deselected), and
    `pytest tests/test_okx_archive_job.py tests/test_okx_unit_switch_edges.py` fails. The test passes only when
    its file runs alone.

The old Phase 256 lines in the same function, for example `realized read incomplete (venue=okx, token=…)`, are
redacted the same way. That is pre-existing. The new line is the one this phase's decision made load-bearing.

**Fix:** Use a key the scrubber does not match, for example `reason=`. The token is a closed vocabulary, never a
credential. EXECUTED: `services.redact.scrub_freeform_string` leaves the `reason=unit_segments_unbound, …` line
unchanged, and turns the shipped `token=` line into `token: [REDACTED] mode=strategy, …`.

```python
logger.warning(
    "derive_broker_dailies: stored unit_segments matches neither binding "
    "(reason=%s, mode=strategy, label=%s)",
    _UNIT_SEGMENTS_UNBOUND, funding_label,
)
```

Also make the test install the production factory, by calling `services.logging_config.configure_logging()` in
the test or through a fixture. That way it asserts on the line production actually emits, and it does not depend
on test order.

### CR-02 (HIGH): A price-gap holdings row is read as a real zero holding, so the estimate books a 0 % coin move on that day and publishes it as "estimated", with no flag (never-invent-data)

**Evidence:** EXECUTED at the derive through `run_switched_derive`, and at the builder.

**Where:**

- `analytics-service/services/job_worker.py`:
  - `_resolve_unit_switch._read_holdings` selects `"symbol, value_usd, asof, holding_type"` only;
  - the skipped-row walk after `unusable_holdings_rows`;
  - `coin_value_by_eod` in `_book_switched_series`.
- `analytics-service/services/unit_switch.py`: `_parse_holdings_row` and `end_of_day_holdings_from_rows`.
- `analytics-service/services/allocator_positions.py`, `fetch_allocator_holdings` (MARKSOURCE D-02). It writes a
  held non-stable asset whose ticker gave no usable price as `value_usd = qty * 0.0 = 0.0`, `mark_price = 0.0` and
  `raw_payload["price_gap"] = True`. Its own docstring says this is "a NAMED GAP row … never a measured $0".

**Issue:** CONTEXT rules that a mixed day without a valuation is never given an invented value: "one unknown move
makes every earlier level unknown". It also rules that a skipped spot row fails closed.

- The poller's gap row parses cleanly. `value_usd` 0.0 is finite and non-negative, so it is not a "skipped" row.
- The resolver never reads `mark_price` or `raw_payload`, so the derive cannot tell a gap from a sale.
- `coin_value_by_eod[day]` becomes `0.0`, the next day's `U_d` becomes `0`, and the run counts as fully known.

A gap row is reachable whenever the BTC/USDT ticker read fails on a poll. The poller logs
`fetch_ticker failed for %d of %d symbols … those balances are price gaps`.

**Executed results:**

| run | gap row | day result | `estimated_days` | withheld | flag | outcome |
|---|---|---|---|---|---|---|
| derive, `_mixed_holdings_rows` | BTC row for the end of day -11 | day -10 stores `+0.000000 %` (clean run: `+0.169459 %`) | 6 | `[]` | none | DONE |
| builder, 256 round-3 fixture | the end of 11-16 | 11-17 reads `+0.00000 %` against a true `+1.26279 %` | all 6 | none | none | n/a |

In the builder run, every earlier day is off as well: 11-10 reads `+1.02767 %` against `+1.04167 %`. The
cumulative return for 11-06..11-20 is `+15.25 %` against a true `+16.89 %`. The factsheet then names those days as
"estimated from daily holdings".

**Fix:** Read the gap marker and treat a gap row as unparseable for the estimate. It then joins
`_switch_skipped_eod_days`, and the all-or-nothing rule withholds the run and raises `mixed_days_unvalued`.

Key the gap on a `mark_price` that is PRESENT and not positive, or on `raw_payload.price_gap`. Do not key it on an
absent `mark_price`: the harness rows carry no such field, so that would send every estimate test to the fallback.

```python
.select("symbol, value_usd, mark_price, asof, holding_type")
...
for _row in holdings_rows:
    if _row.get("holding_type") != "spot":
        continue
    _mark = _row.get("mark_price")
    _gap = _mark is not None and not is_stable_value(str(_row.get("symbol") or "")) and not (
        (_v := _parse_value(_mark)) is not None and _v > 0.0
    )
    if _parse_holdings_row(_row) is not None and not _gap:
        continue
    ...  # existing placement: add asof - 1 to _skipped_days
```

Add a derive test with the poller's exact gap encoding inside the span. Expect the span to be withheld, the flag
raised and no `estimated_days`. The same zero also enters the switch shares, which is pre-existing and recorded
below.

## Warnings

### WR-01 (MEDIUM): The estimate assumes each holdings row is the ~01:00Z snapshot of the end of the previous day, but any later poll on the same UTC day overwrites that row with a mid-day snapshot

**Evidence:** TRACED.

**Where:**

- `analytics-service/services/unit_switch_series.py`: the R3-07 comment block. It says holdings "are snapshots
  taken around 01:00Z on the asof day".
- `analytics-service/services/job_worker.py`: `poll_allocator_positions` calls
  `persist_allocator_holdings(..., today_str)`.
- `analytics-service/services/allocator_positions.py`: `persist_allocator_holdings` upserts on
  `(allocator_id, venue, symbol, asof, api_key_id)`, the unique index `allocator_holdings_owner_venue_symbol_asof_api_key_key`.
- `src/app/api/allocator/holdings/sync/route.ts`: calls `request_allocator_holdings_sync` to enqueue an immediate
  poll.

**Issue:** CONTEXT accepted one approximation: "the coin's move between the day's close and the snapshot". It did
so on the stated premise of a ~01:00Z snapshot. The code does not hold that premise:

- Every poll stamps `asof` = the current UTC day. A manual sync, a retried poll, or the first poll after connect
  can run at any hour.
- Each of those overwrites the asof-day row with a later snapshot, because the conflict target carries `asof`.
- The upsert never deletes a symbol that is no longer held. `allocator_positions.py` says so itself, near line
  1389: "``persist_allocator_holdings`` never deletes". A row set can therefore mix two snapshots.

On the mixed days, the days the owner is converting, a 15:00Z sync after buying the rest of the coin overstates
`qty(d-1)`, and `U_d` is overstated in proportion. As an illustration: going from 75 % to 99.7 % coin overstates
it by about a third. The
estimate is labelled "estimated", but the error falls outside the approximation CONTEXT recorded, and nothing
notes it.

**Fix:** This needs a decision, because it interacts with all-or-nothing. Options:

- Select `updated_at`, which the `allocator_holdings_set_updated_at` trigger maintains, and treat a coin row
  written more than a few hours after `asof` 00:00Z as missing for the estimate. That withholds and flags the run.
- Record the wider approximation in CONTEXT and in the code comment.

Either way, the code comment should not state the 01:00Z premise as a fact.

### WR-02 (MEDIUM, goal gap): For the population R3-07 names, a key added after its owner began moving into a coin, the estimate cannot run when the key's holdings and marks start together, so only the withheld-and-flagged fallback ships

**Evidence:** TRACED. It is a consequence of the decision's premise, not a coding error.

**Where:**

- `analytics-service/services/unit_switch_series.py`: `estimate_regime` and the span check
  (`coin_value_by_eod.get(prev)` for `prev = d - 1`, from `mixed_from_day`).
- `analytics-service/services/job_worker.py`: `_read_holdings` reads the key's own rows. Marks are written per key
  by `_write_nav_mark_for_this_derive`.
- `256-REVIEW.md` R3-07 says it is reachable for "any OKX key added after its owner began moving into a coin".

**Issue:** Holdings rows exist only from the key's first poll, because the history reconstruct is retired (Phase
176 D-04). The daily cron `enqueue_poll_allocator_positions_for_all_keys` polls every live key; this is cited in
`src/app/api/strategies/create-with-key/route.ts`. Nav marks exist from the key's first derive.

ASSUMED, not traced end to end: the first poll and the first derive run on the same day. Take a key connected on
day D where they do:

- The first holdings row describes the end of D-1. The first mark is D-1.
- The estimate needs the end-of-day value for `mixed_from_day` itself. That value is `U` for `mixed_from_day + 1`.
  So it needs `D - 1 <= mixed_from_day`.
- The regime needs `first_mark = D - 1 > mixed_from_day`.

Both cannot hold. For a key connected mid-move, every derive therefore takes the fallback: its mixed days are
withheld and `mixed_days_unvalued` is raised. The R3-04 estimated regime has the same shape.

The estimate is reachable only in three cases:

- legacy keys whose holdings predate the nav-marks rollout, with a move still inside the 93-day bills window;
- keys whose marks lag their holdings by two or more days;
- days on which the mark write failed.

The fixtures model "all holdings, no marks at all". That shape is reachable today only through those three cases.

CONTEXT's all-or-nothing rationale calls a missing holdings day "a rare missing snapshot". For the named
population it is certain. The founder ruled "Estimate from holdings" for that case, and the delivered behaviour
for it is the flagged rescale instead (CONTEXT's rejected option A for R3-07).

**Fix:** Do not send this to a fixer. Route it to the coordinator or founder to choose:

- accept and record that the estimate covers only the legacy and lagged-mark cases; or
- define what values the days before a key's first holdings row get, for example starting the estimate span at
  the first holdings day and withholding only the earlier days. That re-opens the all-or-nothing ruling.

Record the choice in CONTEXT and in the ROADMAP.

## Recorded only (LOW / INFO, not routed)

- **LOW** `_stored_mixed_from_day` (`job_worker.py`): a malformed stored day reads as None with no log line.
  - With an empty census this silently re-creates SF3-01: no mixed day is withheld or estimated, and no flag is
    raised.
  - Reachable only through a foreign or future-version record, since the worker writes a validated day.
  - A shape-only warning, like the SF2-01 line, would make it visible.
- **LOW** the price-gap zero (CR-02) also enters `derive_unit_switch`'s shares.
  - A gap day after S reads as a coin share of 0.
  - `_confirm_stored_switch` now refuses `switch_back` only after seven days running under half, so one gap day
    alone does not refuse. It can still count toward that run.
  - Pre-existing, Phase 256 seam.
- **LOW** `_early_meta` is still discarded after the R3-04 estimated re-run (`unit_switch_series.py`).
  - Guard flags raised by the estimated early run are lost, for example a negative or dust NAV from a large
    estimated move.
  - Same class as the round-3 LOW.
- **LOW** `estimated_days` are carried from the stored record with a regex check only (`_unit_segments_payload`).
  - A shape-valid but impossible day makes the TS `parseDayList` reject the list, and the whole segments view
    falls back to "unavailable".
  - Same pattern as `withheld_days`.
- **INFO** `job_worker.py` `_book_switched_series` builds `coin_value_by_eod` on every OKX switched derive,
  including the founder regime that never reads it. This is harmless.
- **INFO** `unit_switch_series.py`: after this phase the legacy withholding block
  `if mixed_from_day is not None and not estimate_regime:` can never yield a day.
  - Outside the regime, `first_mark <= mixed_from_day`, so `mixed_from_day < d < first_mark` is empty.
  - This is dead code. It is category 3, not necessity.
- **INFO (necessity, generality without instantiation)** `unit_switch_series.py`: `estimate_on_early` always equals
  `first_mark is not None`.
  - The `early is not None` and `mixed_from_day is not None` re-checks inside the regime branch are implied by
    their guards. Their only effect is to narrow types.
  - **Category:** necessity.
- **INFO (necessity, impossible-state guard)** `job_worker.py` `_unplaceable`: a spot row whose `asof` does not
  parse sets the whole estimate to None.
  - `allocator_holdings.asof` is `date NOT NULL` (`supabase/schema/baseline.sql`, `CREATE TABLE allocator_holdings`).
  - The guard rests on judgment, because the read crosses PostgREST.
  - **Category:** necessity.
- **INFO (necessity, phantom requirement)** key mode writes and checks `account_binding`, but the key-mode record
  is read by `kind = "key_inputs:" + api_key_id` (`_read_stored_unit_segments`).
  - A different key never reads another key's record, and the key binding of the key's own record always matches.
    The account binding can therefore never be the deciding match in key mode.
  - CONTEXT asks for "every derive rewrites both", so this is recorded, not a defect.
  - **Category:** necessity.

---

_Reviewed: 2026-12-01T13:51:17Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: standard_

## Round 1, silent-failure hunter (merged by the orchestrator)

- **SF1-01 (MEDIUM, user-facing, EXECUTED)** `mixed_days_unvalued` is not carried across derives. `build_switched_series` sets it only when this derive's own USD index holds the mixed span; once the bills window ages past the span, the next derive carries the withheld days (and the unadjusted older USD points) in `unit_segments` but drops the flag, so the row reads `complete`. Fix: persist a present-only `mixed_days_unvalued: true` in the `unit_segments` record and re-assert it into `meta` while the carried record still holds withheld days. Routed to the fixer round.
- **SF1-02 (MEDIUM, TRACED)** key mode never stamps `mixed_days_unvalued` (no per-key analytics row). Orchestrator disposition: consistent with the coordinator's key-mode re-ruling ("key mode stays exactly as Phase 256 left it", no blocking degrade); the SF1-01 fix persists the flag inside the `unit_segments` record, which key mode writes too, so the key's record names it. No further code.
- LOW (recorded only): a malformed stored `mixed_from_day` reads as None with no log; the account-binding write degrades without a trace (missing secret is already surfaced platform-wide by `REQUIRED_PLATFORM_SECRETS`); a malformed `estimated_days` rejects the whole TS record and the fallback note does not mention estimates; `_early_meta` discarded (more reachable now); `_usd_marks_read_at` parses `marked_at` outside a try (same as the apply block); `_event_flow_instants` not filtered by `latest_close_day` (consistent with rule 10); the resolver's nonlocal holdings stash is overwritten on a second call.

## Orchestrator dispositions (round 1)

- CR-01, CR-02, SF1-01: fixer round.
- WR-01: coordinator ruled option A (fail closed): a coin holdings row whose `updated_at` is at or after 06:00Z on its asof day counts as missing for the estimate. Threshold from the PROD measurement in CONTEXT. Fixer round, with a RED-then-GREEN test.
- WR-02: coordinator ruled option A: accepted and recorded in CONTEXT and ROADMAP, no code.

## Round 2

**Reviewed:** 2026-12-01T14:54:09Z, at head `23723433e`
**Reviewer:** Claude (gsd-code-reviewer)
**Scope:**

- The round-1 fix diff, `git diff 2947158b8 HEAD -- analytics-service src`. It holds commits `748a9a2d1` (CR-02), `7bc4c188d` (WR-01), `4ecca4df1` (SF1-01) and `23723433e` (CR-01).
- It was read against the whole phase diff from `90f5c9ce` and the "Review round 1 rulings" bullet in `261-CONTEXT.md`.
- The fix diff has no `src/` hunk.

**Evidence tags:** the same as round 1.

- **EXECUTED:** the real code was run. The neuter runs used a throwaway copy of `analytics-service/` outside the repo. Each neuter was restored from a byte backup and checked byte-equal afterwards.
- **TRACED:** the code was read only.

No source in the repo was edited.

**Run conditions:**

- The tests ran on local Python 3.14.3; CI and prod run 3.12.
- On a local CPython 3.12, `datetime.fromisoformat` was re-checked against the PostgREST `timestamptz` shapes: a 1-digit fraction, a 5-digit fraction, no fraction and `Z`. It parses all of them, so the WR-01 parse behaves the same on 3.12.
- `mypy --strict --follow-imports=silent` over `services/job_worker.py` and `services/unit_switch_series.py` is clean. That was local mypy 2.0.0, not CI's pinned version.

### Round-1 findings: verified

| finding | verdict | evidence |
|---|---|---|
| CR-01 | FIXED | EXECUTED. Both lines now use `reason=`. `pytest tests -k test_repoint_unbound_record_logs` collects the full suite and passes: 1 passed, 18394 deselected. `tests/test_okx_archive_job.py` together with `tests/test_okx_unit_switch_edges.py` passes: 224 passed. The test installs `logging_config._redact_log_record_factory`, the factory `configure_logging()` installs, and restores the previous one. Neuter: putting `token=` back in the strategy line turns the test RED. |
| CR-02 | FIXED | EXECUTED. The poller's gap row now removes its end-of-day day from `coin_value_by_eod`, so the run is withheld and flagged. See "Neuters" for which arm each case pins. |
| WR-01 | FIXED as ruled | EXECUTED. A non-stable spot row whose `updated_at` is at or after 06:00Z on its asof day, or is null, unparseable or a number, removes its end-of-day day. Neuters RED: the late arm, the null-is-late arm and the stable exemption. |
| SF1-01 | FIXED | EXECUTED. The record persists `mixed_days_unvalued: true`, present-only. A later derive re-asserts it into `meta`, and so into the prestamp, while it still carries withheld days. Neuters RED: the carry off, the `meta` re-assert off, and the `bool(carried_withheld)` condition dropped. |

**Neuters run on the throwaway copy.** Each was run over `test_okx_unit_switch_edges.py`, `test_unit_switch_founder_pin.py` and `test_okx_unit_switch_derive.py`.

| neuter | RED tests |
|---|---|
| WR-01 late arm forced False | all 7 late and unreadable cases. The 05:59:59 control and the stable control stay green. |
| a null `updated_at` read as on time | the 3 unreadable cases |
| stable exemption removed | `test_a_late_row_outside_the_span_or_a_late_stable_row_does_not_block_it` |
| SF1-01 carry forced False | `test_a_later_derive_keeps_the_flag…`, both `[strategy]` and `[key]` |
| SF1-01 `meta` re-assert removed | `test_a_later_derive_keeps_the_flag…[strategy]` |
| `bool(carried_withheld)` dropped | `test_a_stale_flag_with_no_carried_withheld_day_is_not_re_asserted` |
| CR-01 `token=` restored | `test_repoint_unbound_record_logs_a_named_warning_without_ids` |
| CR-02 flag arm off | `[price-gap-flag-alone]` only (1 of 100) |
| CR-02 `mark_price` arm off | `[non-positive-mark-price]` and `[negative-mark-price]` (2 of 100) |
| CR-02 both arms off | all 4 gap cases, including `[poller-encoding]`. Either arm alone catches the poller's own encoding. The priced control stays green. |

No founder-pin test went RED under any neuter. That is expected, because none of these paths is read in the founder regime (see SC-2).

### Regression checks

- **SC-2, strategy mode.**
  - The `_unit_segments_record` build moved above the guard-key loop. Its inputs are `_unit_switch`, `_switched`, `returns`, `_stored_segments`, `_stored_usd_rows` and `ctx.key_row`. None of them is reassigned between the new site and the old one; the code in between only builds `_prestamp_flags` (TRACED).
  - The move is therefore a pure reorder. Its one new effect is the `meta["mixed_days_unvalued"]` re-assert, which needs a stored `mixed_days_unvalued: true`.
  - The founder's record never carries that flag: it is written only when a build raised it, and the founder regime never raises it.
  - The founder pins pass: 153 passed over the six phase modules (EXECUTED).
- **SC-2, key mode.** It returns before the moved block, and its record builder only gained the carry (TRACED). Its founder pins pass (EXECUTED).
- **WR-01 and CR-02 do not touch switch derivation.**
  - Both rules only add days to `_switch_skipped_eod_days`, and only `coin_value_by_eod` reads that set (`job_worker.py`, the R3-07 block before `build_switched_series`).
  - `derive_unit_switch` still gets the unfiltered `_eod_holdings` (TRACED). Every late-row and gap test ends `DONE` with the switch record written (EXECUTED).
  - `coin_value_by_eod` is read only inside `estimate_regime`. The founder regime has a mark on or before `mixed_from_day`, so neither rule can move the founder's account.
- **WR-01 on real PROD rows (TRACED from the schema and the code).**
  - `allocator_holdings.updated_at` is `timestamptz NOT NULL DEFAULT now()`, and a BEFORE UPDATE trigger maintains it (`supabase/schema/baseline.sql`). The fail-closed null and unparseable arms are therefore unreachable on PROD rows; they guard the PostgREST boundary only.
  - No migration bulk-`UPDATE`s `allocator_holdings` (grep over `supabase/migrations`), so no backfill has bumped old rows past the cut.
  - The upsert's conflict target includes `asof`, so a later day's poll cannot touch an earlier asof row.
  - On-time rows from the 04:00Z era stay under 06:00Z by the round-1 measurement. See the LOW below on what the measurement actually covers.
- **The DB constraint on `unit_segments`.**
  - `strategy_analytics_unit_segments_object_chk` checks only that the value is an object, so the new key cannot fail the PROD upsert.
  - The TS `parseUnitSegments` ignores unknown keys, so the factsheet is unaffected (TRACED).

### Warnings

#### R2-WR-01 (MEDIUM, user-facing): a price-gap or late row for ANY non-stable symbol withholds the whole estimate, though the estimate reads only the switch coin's value

**Evidence:** EXECUTED for the behaviour; prevalence on PROD is UNMEASURED.

**Where:** `analytics-service/services/job_worker.py`, `_resolve_unit_switch`, the holdings walk.

- `_price_gap` and `_late_snapshot` are computed for every non-stable spot row.
- A hit adds `asof - 1` to `_skipped_days`.
- The `coin_value_by_eod` build then drops that whole day: `if day not in _switch_skipped_eod_days`.
- The estimate itself uses only `values.get(switch.coin, 0.0)`.

**Issue:** the round-1 rulings word both rules about "a coin holdings row", meaning the coin whose value the estimate reads. The code applies them to any non-stable symbol.

Probe on the throwaway copy: the 256 round-3 harness (`_mixed_holdings_rows`, with BTC as the switch coin) plus ONE extra ETH row on `asof = day -11`, inside the span.

| extra ETH row | `estimated_days` | `withheld_days` | `mixed_days_unvalued` |
|---|---|---|---|
| clean (`mark_price` 3000, on time) | all 6 mixed days | `[]` | absent |
| the poller's gap encoding | none | all 6 mixed days | `True` |
| written at 15:00Z on its asof day | none | all 6 mixed days | `True` |

In both failing cases the BTC value for that day is a valid on-time measurement. The estimate is withheld anyway, and the strategy is promoted to `complete_with_warnings`. Under all-or-nothing this lasts for as long as the row stays in the span, and the row never changes.

**Reachability (TRACED):**

- **Gap.** A persistent gap on a symbol OKX has no `{asset}/USDT` ticker for blocks every estimate for that key. Examples are a dust or delisted token, or a fiat balance not in `STABLECOINS`. The MARKSOURCE census of 2026-10-27, cited at `DUST_FLOOR_SHARE` in `services/price_rule.py`, found no unpriced balance on PROD, so this shape is latent today.
- **Late.** A later same-day poll rewrites every held symbol, so a late ETH row usually comes with a late BTC row. The marginal case is a coin bought, or the switch coin sold out, between the 01:00Z poll and a later sync. That case is narrow.

This is fail-closed over-withholding, never invented data. It also departs from the house's own unpriced-balance rule: `gap_disposition` leaves a dust gap out by name rather than holding the day.

**Fix:** key the two new rules to the symbol. Keep the day-wide removal for an unparseable row, which CONTEXT's all-or-nothing wording covers. Collect the gap and late hits as `(end_of_day, SYMBOL)` pairs, and drop a day from `coin_value_by_eod` only when the pair names `switch.coin`:

```python
# in the walk: unparseable rows stay day-wide; gap/late rows are per symbol
if _parse_holdings_row(_row) is None:
    _skipped_days.add(eod)
elif _price_gap or _late_snapshot:
    _skipped_symbol_days.add((eod, str(_row.get("symbol") or "").strip().upper()))
...
coin_value_by_eod = {
    day: float(values.get(switch.coin, 0.0))
    for day, values in _switch_eod_holdings
    if day not in _switch_skipped_eod_days and (day, switch.coin) not in _switch_skipped_symbol_days
}
```

Add the ETH-in-span gap and late cases above as GREEN controls, expecting the estimate to stand, beside the existing BTC cases, which stay withheld.

**Disposition is the coordinator's.** The fix is small and does not reopen a ruling. If the coordinator instead reads "a coin holdings row" as any coin, record that in CONTEXT and downgrade this finding.

### Recorded only (LOW / INFO, not routed)

- **LOW, TRACED: the 06:00Z rationale probably credits the 01:00Z cron with the old 04:00Z cron's tail.**
  - The comments in `job_worker.py` (`_UNIT_SWITCH_HOLDINGS_LATEST_SNAPSHOT`) and in the `unit_switch_series.py` docstring and R3-07 block say the 01:00Z cron "writes up to about 4.3 h after 00:00Z".
  - The poller was scheduled `0 4 * * *` (migration `20260420073003_allocator_holdings.sql`). The MARKSOURCE runbook (`docs/runbooks/marksource-legacy-chain-move-go-live.md`, landed 2026-10-28) moved it to `0 1 * * *`.
  - The round-1 60-day window therefore spans both schedules. Its p50 of 1.16 h fits the 01:00Z slot, and its p90 to max of 4.16 to 4.29 h fit the 04:00Z slot.
  - The 06:00Z cut still clears both. However, the rows the estimate can actually reach (WR-02: holdings older than the key's marks) are mostly 04:00Z-era rows, which sit about 1.7 h under the cut.
  - Rows 60 to 93 days old (still inside the bills window), and any older span reached through a stored `mixed_from_day`, were not measured.
  - Re-measure by schedule era before relying on the margin, and correct the comment's attribution.
- **LOW, TRACED: one late row anywhere in the span withholds the whole span on every later derive.** The row is never rewritten, and the flag now persists with the carried withheld days. This is the accepted consequence of option A, and SF1-01 makes it visible. It is recorded so nobody reads the permanence as a defect later.
- **INFO, necessity (impossible-state guard): the `raw_payload.price_gap` arm, and the "absent `mark_price`" carve-out it rests on.**
  - `allocator_holdings.mark_price` is `numeric NOT NULL` (`supabase/schema/baseline.sql`).
  - The poller writes `mark_price` 0.0 whenever it sets `price_gap` (`allocator_positions.py`, the spot row build), and stable rows carry 1.0.
  - The `mark_price <= 0` arm alone therefore catches every PROD gap row. The comment "the stable rows and older rows carry none" is false against the schema.
  - The `price-gap-flag-alone` test models a row PROD cannot hold.
  - Selecting `raw_payload` also pulls every derivative row's capped payload into each 1000-row holdings page, for an arm that adds nothing.
  - **Category:** necessity.
- **INFO, TRACED: the fail-closed null and unparseable `updated_at` arms of WR-01 are also unreachable on PROD.** The reason is `updated_at NOT NULL DEFAULT now()`. The ruling asked for fail-closed and the cost is nil, so this is recorded only.
  - **Category:** necessity.

**Tests run (EXECUTED), from `analytics-service/`:**

- **The six phase modules:** 153 passed. They are `test_okx_unit_switch_edges`, `test_okx_unit_switch_derive`, `test_unit_switch_founder_pin`, `test_unit_switch_edges`, `test_unit_switch_series` and `test_mixed_days_unvalued_flag`.
- **CR-01 order dependence:** `pytest tests -k test_repoint_unbound_record_logs` gave 1 passed. `test_okx_archive_job.py` together with `test_okx_unit_switch_edges.py` gave 224 passed.
- **The full suite was not re-run in round 2.**

**Round 2 verdict:**

- All four round-1 findings are fixed, and each fix's tests can fail.
- No regression to SC-2 or to switch derivation.
- One new MEDIUM, R2-WR-01: over-withholding, user-facing, latent on PROD today. It goes to the coordinator.

_Reviewed: 2026-12-01T14:54:09Z. Reviewer: Claude (gsd-code-reviewer). Depth: standard._

## Round 2, fixes and silent-failure hunter (merged by the orchestrator)

- R2-WR-01 (MEDIUM, user-facing) fixed in `cc3f736f7`: price-gap and late-snapshot hits are recorded per symbol and drop an end-of-day from the estimate only when the hit is on the switch coin; an unparseable spot row still drops the whole day. PROOF-01 in the fixer's report: 3 failed / 1 passed on the pre-fix code, restored with cp, `cmp` silent, 4 passed.
- Silent-failure hunter round 2 over `2947158b8..HEAD`: no CRITICAL, HIGH or MEDIUM. LOW recorded only: `test_a_gap_row_outside_the_span_does_not_block_it` lost its bite after R2-WR-01 (its row is ETH; a BTC row at day -19 would restore it); a gap or late withhold logs no cause line; a stringified `raw_payload` is not read as a gap (unreachable on PROD, `mark_price` 0.0 catches it); the 04:00Z-cron-era rows and the gap zero in the switch shares (round 2 pointers).

## Round 3

**Reviewed:** 2026-12-01T15:20:46Z, at head `8282b696c`
**Reviewer:** Claude (gsd-code-reviewer)
**Scope:** narrow. Commit `cc3f736f7` (`git show cc3f736f7 -- analytics-service`), the R2-WR-01 fix, read against the Round 2 finding and the code it touches. It covers `_resolve_unit_switch`'s holdings walk, the R3-07 `coin_value_by_eod` build, `_parse_holdings_row`, `_stored_unit_switch`, `derive_unit_switch` and the estimate in `build_switched_series`.

**Evidence tags:** the same as rounds 1 and 2. Neuters and probes ran on a throwaway copy of `analytics-service/` in the session scratchpad, not in the repo. Each neuter was restored from a byte backup and checked with `cmp`, and the copy was deleted afterwards. No source in the repo was edited, and `git status` is clean.

**Run conditions:** local Python 3.14.3 (CI and prod run 3.12), and local mypy 2.0.0.

### R2-WR-01: FIXED (EXECUTED)

- A price-gap or late-snapshot hit now records `(asof - 1, parsed symbol)`. `coin_value_by_eod` drops a day only for `(day, switch.coin)`. An unparseable row still adds its day to `_switch_skipped_eod_days`, and an unplaceable `asof` still sets `None`.
- `derive_unit_switch` still gets the unfiltered `_eod_holdings`. The new set is read only at the estimate site.

**Neuters**, each run over `test_okx_unit_switch_edges.py`, `test_unit_switch_founder_pin.py`, `test_okx_unit_switch_derive.py` and `test_okx_unit_switch_key_mode.py` (115 tests):

| neuter | result |
|---|---|
| `(day, switch.coin) not in _switch_skipped_symbol_days` replaced by `True` | 11 RED: all 4 BTC gap cases and all 7 BTC late or unreadable cases |
| per-symbol hit made day-wide again (the pre-fix behaviour) | 3 RED: the three new ETH-in-span controls |
| unparseable row no longer day-wide | 2 RED: `test_estimate_an_unparseable_spot_row_in_the_span_fails_closed` and the new `test_an_unparseable_eth_row_inside_the_span_still_withholds_the_whole_day` |

Every arm of the change bites. No founder-pin test went RED under any neuter.

### Regression checks

- **Symbol casing against `switch.coin`.**
  - TRACED: the pair's symbol is `_parse_holdings_row(row)[1]`, which is stripped and upper-cased. That is the same function and normalisation that keys `end_of_day_holdings_from_rows`, so the pair and the `values` dict always agree.
  - TRACED: `switch.coin` is upper-case on both paths. A fresh derive uses `raw_coin.upper()` in `derive_unit_switch`. A stored switch passes `_stored_unit_switch`'s `[A-Z]{2,10}` gate.
  - EXECUTED: a probe set the switch coin's in-span row to symbol `" btc "`, `"btc"` and `"Btc"`, each with the poller gap and with a 15:00Z write. All 6 cases were withheld and flagged.
- **The CR-02 prior arm (`_resolve_unit_switch({})`).**
  - TRACED: the new nonlocal is assigned beside `_switch_skipped_eod_days`, in the same call, after the walk. Every early return before it returns a refusal token, and a token never reaches the estimate. An empty census only changes what `derive_unit_switch` concludes; it does not change the walk.
  - EXECUTED: instrumented probe on the copy. Derive 1 had a fresh census and derive 2 had aged bills, a stored record and an empty census. On derive 2 the `{}` call did populate the set: `[('…-19', 'ETH')]` and `[('…-19', 'BTC')]` respectively. Derive 2 ran no estimate span, because the estimated days are carried from the record (T-261-19).
  - The outcome is identical on the pre-fix `job_worker.py` (`cc3f736f7^`) for both the ETH and the BTC row. So the CR-02 arm is unchanged in effect. Not a regression.
- **Founder pin (EXECUTED).** `tests/test_unit_switch_founder_pin.py` alone: 3 passed. The founder regime has a mark on or before `mixed_from_day`, so `estimate_regime` is false and `coin_value_by_eod` is never read (TRACED).
- **The existing BTC gap and late tests still withhold (EXECUTED).** All 11 pass at head, and all 11 go RED when the new symbol filter is neutered (table above).
- **Fabricated zero (TRACED).** Could a day kept only by another coin's late row now read the switch coin as a real `0.0`? No. `persist_allocator_holdings` only upserts on a conflict target that includes `asof`, and it never deletes (`services/allocator_positions.py`). So the on-time 01:00Z switch-coin row survives a later same-day poll. If the switch coin was bought after 01:00Z, its own row is late and its pair drops the day.
- **Suites (EXECUTED).**
  - The 9 unit-switch modules plus `test_okx_archive_job.py`: 459 passed.
  - `-k "unit_switch or derive_broker or broker_dailies or holdings"` over `tests/`: 507 passed.
  - `test_broker_dailies.py`, `test_derive_broker_dailies_dualmode.py` and `test_okx_archive_derive_survival.py`: 167 passed.
  - `mypy --strict --follow-imports=silent` over `services/job_worker.py` and `services/unit_switch.py`: clean.

### Findings

No CRITICAL, HIGH or MEDIUM.

**LOW (recorded only, not routed):**

- **The stable exemptions are now inert for the estimate (TRACED).** Both rules still check `not is_stable_value(...)`: the gap's `mark_price` arm and the late arm. A stable symbol can never equal `switch.coin`, because a fresh derive refuses a stable coin and a stored one was written from a fresh derive. So a stable hit can no longer drop a day, with or without the exemption. Round 2's stable-exemption neuter turned `test_a_late_row_outside_the_span_or_a_late_stable_row_does_not_block_it` RED. That test can no longer fail for that reason; its USDT row is now an outside-the-rule control. This is harmless.
- **Concur with the round-2 silent-failure hunter (TRACED).** `test_a_gap_row_outside_the_span_does_not_block_it` lost its bite: its row is ETH, which no longer blocks anywhere. A BTC gap row at `asof` day -19 would restore the "outside the span" meaning. The late rule's outside-span control already uses a BTC row.
- **Fixture cosmetic.** The new ETH gap case reuses `_POLLER_GAP`, whose `raw_payload.asset` is `"BTC"`. The code does not read that field, so the result is unaffected.

---

_Reviewed: 2026-12-01T15:20:46Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: standard (narrow, round 3)_
