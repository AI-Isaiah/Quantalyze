---
phase: 265-carriedmediums-the-six-mediums-carried-from-v1-22-are-fixed
reviewed: 2026-12-06T12:39:13Z
depth: deep
files_reviewed: 40
files_reviewed_list:
  - analytics-service/docs/STATUS_CONTRACT.md
  - analytics-service/routers/exchange.py
  - analytics-service/services/analytics_runner.py
  - analytics-service/services/binance_sync_flags.py
  - analytics-service/services/closed_sets.py
  - analytics-service/services/job_worker.py
  - analytics-service/tests/fixtures/validate_key_venue_transient_contract.json
  - analytics-service/tests/test_binance_sync_flags.py
  - analytics-service/tests/test_binancefills_cursor.py
  - analytics-service/tests/test_binancefills_e2e.py
  - analytics-service/tests/test_csv_analytics_runner.py
  - analytics-service/tests/test_derive_broker_dailies_dualmode.py
  - analytics-service/tests/test_ingestion_mt5.py
  - analytics-service/tests/test_mt5_server_known.py
  - analytics-service/tests/test_mt5_validate.py
  - analytics-service/tests/test_mt5_validate_parity.py
  - analytics-service/tests/test_mtm_single_key.py
  - analytics-service/tests/test_raw_5xx_census.py
  - analytics-service/tests/test_sync_trades_store_truth.py
  - analytics-service/tests/test_validate_key_venue_transient.py
  - scripts/mutation-floors.mjs
  - src/__tests__/gate-family-meta.test.ts
  - src/__tests__/mutation-annotation-parser.test.ts
  - src/__tests__/mutation-runner-floors.test.ts
  - src/app/(dashboard)/strategies/new/wizard/steps/MultiKeyConnectStep.test.tsx
  - src/app/factsheet/[id]/v2/basis-context.tsx
  - src/components/strategy/UpdateMt5SecretDialog.test.tsx
  - src/lib/dialog-envelope.invariant.test.ts
  - src/lib/factsheet/composite-read-path.headline-basis.test.ts
  - src/lib/factsheet/composite-read-path.test.ts
  - src/lib/factsheet/composite-read-path.ts
  - src/lib/seam-venue-vocabulary.invariant.test.ts
  - src/lib/wizardErrors.test.ts
  - src/lib/wizardErrors.ts
  - src/lib/wizardKeyRosters.test.ts
  - supabase/migrations/20261206120000_api_keys_venue_server_normal_form.sql
  - supabase/migrations/down/20261206120000-rollback.sql
  - supabase/tests/test_api_keys_venue_identity_uniq.sql
  - supabase/tests/test_swap_account_slot.sql
  - tests/lib/validate-key-venue-transient-parity.test.ts
findings:
  critical: 0
  warning: 2
  info: 6
  total: 8
  necessity: 0
status: clean
---

# Phase 265: Code Review Report

**Reviewed:** 2026-12-06T12:39:13Z
**Depth:** deep
**Files Reviewed:** 40
**Status:** issues_found

## Summary

Scope: `git diff e45f356f4..HEAD -- . ':!.planning'` on branch `gsd/phase-265-carriedmediums`. I covered all six entries and traced each across modules. That meant reading the producers in `services/exchange.py`, the `_last_success_snapshot` builder, the `/process-key` validate sites, every `isOptionsCashWallet*` reader in `src/`, the TypeScript substring cascade, and all three `venue_server` normalisers.

Five of the six fixes hold up under tracing:

- **`[225-VENUE-SERVER-NORMALISED-CHECK]`**: the CHECK expression matches all three normalisers. `normalise_venue_server` strips exactly `" \t\r\n"` and then lower-cases. `normaliseVenueServer` uses the same edge set, and the SQL stamp uses `lower(btrim(.., E' \t\r\n'))`. None of them can output an ASCII upper-case letter or ASCII edge whitespace, so the CHECK can never refuse a normaliser's output.
  - The `COLLATE "C"` pin makes the comparison deterministic.
  - The blank leg keeps `api_keys_venue_server_valid` refusing blank values by name: CHECKs are evaluated in name order, and `n` sorts before `v`.
  - There is no data-reading guard, and `lock_timeout` is set.
  - A multi-line scan of every `INSERT INTO api_keys (... venue_server ...)` in `supabase/tests` and `scripts/pg-lane/fixtures` found no direct non-normalised write, apart from the new arm's own deliberate ones. The e2e seed writes through the RPC.
- **`[225-SWAP-LOCKSET-PIN]`**: the regex matches the lock query at `20261123180100_swap_account_slot.sql:149-152`, and the `OR false` edit has exactly one occurrence. The re-point `WHERE` clauses cannot satisfy the pattern.
- **`[251-FLAG-WRITE-FAILURE-LOG]`**: every name the log reads is bound on every path. `owned_before` is `{}` when the daily read did not run. No exception text and no `exc_info` is logged.
- **`[252-SINGLEKEY-OPTIONS-CASH]`**: `mtm_attempted` is set only under `not is_key_mode and pnl_basis == DEFAULT_PNL_BASIS and has_option_activity` (`job_worker.py` near 8730). The stamp therefore cannot reach a perp-only, ccxt, key-mode or MTM-headline book. The CSV rebuild carries it (`analytics_runner.py` `_mtm_reason` under `not _was_composite`). No TypeScript withhold reader is gated on `composite`, so the stamp reaches the factsheet, OG card, Compare, the percentile population and the figure records.
- **`[225-MT5-SERVER-MISMATCH-TRANSIENT-COPY]`**: login is checked before server in `run_probe`, so a concurrent re-login onto another account still answers the login half. The new detail hits no needle of the TypeScript cascade at `wizardErrors.ts` near 6260-6330, which I checked against the live source, not only the Python hand copy. The wizard and the rotate dialog both resolve the code by machine code first.

The sixth entry, **`[253-BINANCE-SYMBOLS-ON-PUBLIC-FLAGS]`**, does not meet its own gate. The entry's gate is "an anon PostgREST read of a published strategy's `data_quality_flags` returns no symbol string". The phase maps the seven named list keys to counts, and the writer test plants only those seven, but two other routes still put symbol strings into the same anon-readable column:

- the raw exception text stored in `phase2_error` (WR-01);
- the nested `last_success_snapshot.flags` copy, which the new legacy drop does not reach (WR-02).

Both are data-disclosure findings of MEDIUM severity in this project's scale.

I read the necessity rubric (`necessity-review.md`) and found no necessity findings. The top-level legacy-list drop is not a phantom requirement: the cross-venue `*_samples` keys can be written by pre-deploy code up to the moment of deploy.

TEST's `api_keys` data was not measured for the new CHECK (CONTEXT measured PROD only). TEST's schema is a schema-only copy that CI writes into, and every corpus writer found here normalises. A refused TEST apply would block the PROD apply, so read TEST's marker and run the same census on TEST before merge if that is cheap.

## Warnings

### WR-01: `phase2_error` still puts a Binance symbol name and raw venue text on the anon-readable `data_quality_flags`

**Severity:** MEDIUM (data disclosure; the `[253-BINANCE-SYMBOLS-ON-PUBLIC-FLAGS]` gate is not met)
**File:** `analytics-service/services/job_worker.py:2902` and `:3166` (`phase2_error_message = str(e)[:200]` / `str(exc)[:200]`), written at `:3536` (`existing_flags["phase2_error"] = phase2_error_message or "unknown"`); source text at `analytics-service/services/exchange.py:1000-1007` (`BinancePerSymbolFetchError.__init__`), raised at `:3270`
**Issue:**
- When the Binance fills walk fails for every symbol, `fetch_raw_trades` raises `BinancePerSymbolFetchError`. Its message is `"Binance per-symbol fetch failed for ALL N symbols (e.g. BTCUSDT); first error: <repr of the ccxt error>"`.
- The generic `except Exception as e` arm in Phase 2 stores `str(e)[:200]` as `phase2_error`, and the stamp upserts it into `strategy_analytics.data_quality_flags`.
- That is the column the phase's own docstring calls "readable by anon for every published strategy".
- The symbol name sits at about character 55, well inside the 200-character cut, and the ccxt `repr` can carry more venue text such as a request URL with a `symbol=` parameter.
- The persist-failure arm at `:3166` stores a raw PostgREST error the same way. The new 251 log arm already refuses to log that kind of text for exactly this reason ("a PostgREST error can carry column or row text").
- So the founder ruling "counts only on the public row, names in the operator log" is not met on this path.
- `TestNoSymbolStringOnPublicFlags` cannot see it: it plants only the seven list keys through `raw_dq_flags` and never makes the fills walk raise.
- This predates Phase 265, but the phase deletes the TODOS entry whose gate it leaves unmet.

**Fix:** store a static token in place of the text, and send the text to the log only:
```python
# both Phase-2 arms
phase2_error_message = type(e).__name__          # e.g. "BinancePerSymbolFetchError"
logger.warning("... strategy %s: %s", strategy_id, str(e))  # the names stay in the operator log
```
Then add a test arm to `TestNoSymbolStringOnPublicFlags`:
- have the fills walk raise `BinancePerSymbolFetchError(["ZQXA265USDT"], RuntimeError("ZQXB265USDT"))`;
- assert that `_planted_strings_in(flags, ...)` is empty on the upserted payload.

Show it RED on the current `str(e)[:200]` first. If the founder prefers to keep the free text, book this as a new MEDIUM. Do not close `[253-...]` with the gate unmet.

### WR-02: the legacy-list drop is top-level only; `last_success_snapshot.flags` can keep symbol lists on the public column

**Severity:** MEDIUM (data disclosure, residual of `[253-BINANCE-SYMBOLS-ON-PUBLIC-FLAGS]`; how big depends on PROD data that is unmeasured)
**File:** `analytics-service/services/job_worker.py:3482-3487` (the `for legacy_list_key in SYMBOL_LIST_COUNT_KEYS` drop); `analytics-service/services/job_worker.py:4677-4711` (`_last_success_snapshot`: `kept = {k: v for k, v in flags.items() if k != LAST_SUCCESS_SNAPSHOT_KEY}` then `copy.deepcopy(kept)`, and on the carry branch `copy.deepcopy({... "flags": prior_flags})`)
**Issue:**
- `_last_success_snapshot` deep-copies the WHOLE prior flags into `data_quality_flags.last_success_snapshot.flags` at each derive. Under pre-265 code a sync could write `fee_currency_mismatch_samples` or `unknown_trade_side_samples` at the top level; these are written for every venue, including PROD's OKX and Bybit keys. The next derive then copied the samples into the snapshot, and its prestamp and the CSV rebuild dropped them from the top level.
- So a row can carry `"okx:BTC-USDT:BTC"`-shaped strings nested in the snapshot while its top level is clean. CONTEXT's PROD census (0 rows) named the keys and does not cover the nested path.
- After deploy:
  - the sync's new drop pops top-level keys only;
  - the legacy tests do not exercise the nested path: `test_a_legacy_list_on_the_stored_row_is_dropped_on_the_next_write` uses an opaque `{"k": 1}` snapshot, and the dual-mode derive test has `computed_at: None`;
  - a healthy strategy heals at its next successful derive cycle;
  - a strategy on a failure chain keeps the snapshot "carried forward unchanged" (the docstring's own words), with the names in it, indefinitely.

**Fix:** measure first. Run, PROD marker query first:
```sql
SELECT count(*) FROM strategy_analytics
 WHERE data_quality_flags->'last_success_snapshot'->'flags' ?| array[
   'binance_partial_symbols','binance_unlisted_symbols','binance_page_cap_symbols',
   'binance_untimed_page_symbols','binance_deadline_symbols',
   'fee_currency_mismatch_samples','unknown_trade_side_samples'];
```
If the count is 0, record it as the residual's measurement. If it is not 0, apply the same drop in `_last_success_snapshot` on both branches, so every snapshot it builds or carries holds counts only:
```python
from services.binance_sync_flags import SYMBOL_LIST_COUNT_KEYS
kept = {k: v for k, v in flags.items()
        if k != LAST_SUCCESS_SNAPSHOT_KEY and k not in SYMBOL_LIST_COUNT_KEYS}
# and on the carry branch: prior_flags = {k: v for k, v in prior_flags.items() if k not in SYMBOL_LIST_COUNT_KEYS}
```
Pin it with a snapshot that holds a planted nested list, shown RED first.

## Info (LOW / INFO, recorded here only per TODOS rule a)

### IN-01: the rotate-secret dialog shows a dangling "If it matches" bullet (LOW)

**File:** `src/lib/wizardErrors.ts`, the `KEY_MT5_SERVER_MISMATCH` entry (`fixRequires: [REQUIRES_CONNECT_SURFACE, null, REQUIRES_CONNECT_SURFACE]`)
**Issue:** in `UpdateMt5SecretDialog` slots 0 and 2 are hidden, so the only bullet left is "If it matches, try again in a few minutes…", and it refers to a check the dialog never asks for. The dialog also has no server field, yet the title says "the one you entered". The sibling `KEY_MT5_SERVER_UNKNOWN` has the same shape ("If the name is right, …"), so this is a precedent the codebase already accepts.
**Fix:** add a slot-1 variant for the non-connect surface, for example "Try again in a few minutes. If it keeps happening, reconnect the key with the server shown in your MT5 login window, or send the correlation id below through the contact form."

### IN-02: the `/process-key` validate sites do not catch `Mt5ServerMismatchError` (INFO, pre-existing, dormant)

**File:** `analytics-service/routers/process_key.py:1171-1173` and `:2080-2082`
**Issue:** both `adapter.validate` call sites catch only `(Mt5SessionAbandoned, Mt5TerminalBusyError)`. A server mismatch re-raised by `Mt5Adapter.validate` (`services/ingestion/mt5.py:409-421`) would leave as a bodyless 500, which means "permanent" under STATUS_CONTRACT R-1. It is unreachable today: the validate-and-encrypt route uses `/api/validate-key`, the unified `/process-key` path is `process-key-unified-dormant`, and mt5 is admitted to the long-fetch flows only. Revive the path and this becomes a 500.
**Fix:** when either path is revived, answer `Mt5AccountMismatchError` there with the same 424 shapes the router uses.

### IN-03: transition window for single-key options books (LOW)

**File:** `analytics-service/services/job_worker.py:13437-13444` (stamp) and `:13635` (snapshot)
**Issue:** take the first derive after deploy for a single-key options book. Its snapshot copies the pre-265 flags, which carry no reason. If that run's compute fails, `effectiveListFlag` reads the snapshot generation, and the last-success cash figures show unwithheld until the next success. PROD has 0 such strategies (CONTEXT), so nothing is exposed today.
**Fix:** none needed now. Note it in the ship CHANGELOG with the other residuals.

### IN-04: the symbol-name WARNING fires on every sync while a list persists (LOW)

**File:** `analytics-service/services/job_worker.py:3453-3462`
**Issue:** `binance_unlisted_symbols` is "named on every run" by design. Each sync of such a strategy now emits one WARNING carrying the names, which become Sentry breadcrumbs and log noise. It is by ruling and harmless, but unbounded in count.
**Fix:** optional. Log at INFO, or only when the set changes against the stored counts.

### IN-05: `owned_written` lists stored keys this run did not write (LOW)

**File:** `analytics-service/services/job_worker.py:3614-3617`
**Issue:** when the ccxt daily read did not run (for example on MT5), `owned_written` lists the stored `daily_pnl_*` keys that were merely carried in the payload. The MT5 test's stored `daily_pnl_truncated_okx` is such a key. The label overstates what this run wrote.
**Fix:** name the field `owned_in_payload`, or log it only when `phase1_read_ran`.

### IN-06: `_CASCADE_NEEDLES` is a hand copy of the TypeScript cascade (INFO, pre-existing)

**File:** `analytics-service/tests/test_mt5_server_known.py:266-282`
**Issue:** the new sweep `test_server_mismatch_detail_collides_with_no_cascade_needle` checks against a hand-typed list. I checked it against `classifyKeyValidationError` today and it is complete, but nothing stops it drifting when a needle is added on the TypeScript side.
**Fix:** derive the needles from `wizardErrors.ts`, or add a TypeScript test that sweeps `MT5_SERVER_MISMATCH_DETAIL` from the contract fixture through `classifyKeyValidationError` and asserts the answer is `UNKNOWN`.

---

_Reviewed: 2026-12-06T12:39:13Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: deep_

## Silent-failure hunt

**Scope:** `git diff e45f356f4..HEAD -- . ':!.planning'` on `gsd/phase-265-carriedmediums`, read-only. WR-01 and WR-02 above are not repeated. No database and no Docker: the two new SQL arms, the lane floors and the pytest/vitest suites were READ, not run, so "RED under neuter" claims in the SUMMARYs are unverified here.

**Verdict:** one MEDIUM. The rest of the new code fails loud where it matters: the 251 arm logs by names bound on every path, the MT5 router arm raises a coded 424 rather than returning a `valid`-shaped answer, and `KEY_MT5_SERVER_MISMATCH` resolves by machine code ahead of the substring cascade (I re-checked the Python detail against the TypeScript needles, and it hits none).

### SFH-01: the single-key options stamp erases the MTM degrade cause from every persisted and user-visible channel, and turns a self-healing transient into a steady "not valued at market prices" (MEDIUM, user-facing; PROD exposure today is 0 strategies)

**File:** `analytics-service/services/job_worker.py`, `run_derive_broker_dailies_job`, the `if mtm_attempted:` block that overrides `_prestamp_flags["mtm_gated_reason"]` with `MTM_REASON_OPTIONS`; read side `src/app/factsheet/[id]/v2/basis-context.tsx` (`mtmDisabledReasonCopy`, `mtmReasonTone`).

**Failure scenario:** a Deribit single-key options book whose MTM second pass times out (`mtm_second_pass_timeout`), loses the same-anchor race (`mtm_anchor_race`), or hits an option row missing its fee or position (`mtm_option_row_field_missing`).
- Before Phase 265 the public flag carried that exact reason. The factsheet had purpose-built copy for each: the two transients say "temporarily unavailable ... will be retried on the next data refresh" in the amber `transient` tone, and the row-field case says an options entry in the venue ledger is missing its fee or position.
- Now the flag carries `unsmoothed_options_book` on every attempted pass, so all four degrade reasons render the one steady sentence "open option positions are not valued at market prices ... headline figures ... are withheld", muted. The `transient` branch of `mtmReasonTone` is now dead for single-key options books.
- The cause survives only in one WARNING on that derive. I grepped `scripts/`, `supabase/migrations/` and `analytics-service/` for readers of `mtm_gated_reason`: the only ones are the three producer files. There is no operator query, no admin card and no Sentry event for it (WARNING is a breadcrumb only). The test comment itself calls the log "the operator's only record of why the MTM object is missing".
- Net: a degrade that heals on the next refresh looks permanent to the owner, and one that needs support (row field missing) looks identical to the others and gets no pointer. This is a fallback that masks the underlying problem. The override itself is required (Phase 252's withhold is strict equality on one string, and withholding on a degraded options book is the honest direction), so the finding is that the cause was dropped rather than moved.

**Minimal fix:** keep the single slot as it is, and persist the superseded degrade reason in a second fixed-constant key (for example `mtm_degrade_reason`, set only when `mtm_gated_reason is not None`). Carry it through the CSV finalizer next to `mtm_gated_reason`. Have `mtmDisabledReasonCopy` and `mtmReasonTone` prefer it for the toggle's disabled copy and tone when it is present. If the founder rules the loss acceptable, record that as a dated ruling in CONTEXT and the CHANGELOG known limits, and reword the "CORRECTED 2026-12-06" note in `basis-context.tsx`, which currently says only that the replaced reason "is named in an operator-log WARNING". With PROD at 0 such strategies, either is cheap before anyone is exposed.

### LOW / INFO (not for TODOS.md, per rule a)

- **L-1** `symbol_lists_to_counts` (`analytics-service/services/binance_sync_flags.py`) drops a list that is non-empty but holds a non-str item with neither a count, names, nor a log line, and `test_symbol_lists_to_counts_drops_a_malformed_list_with_neither_count_nor_names` pins that silence. The cursor gate reads the raw list by truthiness in the same function, so the cursor would be held while no flag explains it. Unreachable today (the `_record_dq_flag` producers append str symbols), so LOW. Safer shape: count `len(value)` for any non-empty list and withhold only the names.
- **L-2** The new 251 ERROR line (`job_worker.py`, `_stamp_phase2_flags` except arm) names `phase1_*` and the owned `daily_pnl_*` keys but not `phase2_failed` or whether the lost write held the legacy-list drop. A lost `phase2_fill_ingestion_failed` stamp, the "silent-lag" signal for the admin health card, cannot be recognised from it. The founder's wording asked only for the phase1 and owned names, so this is a gap in the ask, not a miss. The arm still swallows the failure and the job returns DONE, as before.
- **L-3** The legacy-list drop sits inside `if needs_flag_write:`. A run with ingestion off, or an MT5 run with no daily read, never reaches it, so a pre-265 row heals at the next derive prestamp instead. PROD has 0 such rows (CONTEXT).
- **L-4** `test_the_worker_keeps_retrying_a_session_on_another_server_with_a_named_message` asserts `kind != "permanent"`, which also passes for `unknown`. The comment says unknown and transient both retry, so it is a deliberate pin of the invariant that matters, but it would not notice a flip between the two.
- **L-5** `test_options_reason_survives_finalizer_single_key` passes on pre-265 code, because the `_was_composite`-guarded carry in `analytics_runner.py` already existed. It is a regression pin (its neuter instruction is valid), not a RED gate for the entry. The SUMMARY should not present it as one.
- **L-6** "Session reported no server" (an absent, None or blank `account_info().server`) now tells the user to check the server name against their MT5 login window. That cause may be our terminal's state, not their input. The copy hedges ("or reported none", "submitting it again can end here too") and the founder ruled "New retryable message", so recorded only.
- **L-7** The new symbol-names WARNING interpolates the lists unscrubbed (`fee_currency_mismatch_samples` is not passed through `scrub_freeform_string` at its producer, unlike `unknown_trade_side_samples`) and fires on every sync while a list persists. As a Sentry breadcrumb the names then ride along on any later event from that task. By ruling ("names in the operator log"), but unbounded in count (see IN-04).
- **L-8** Key-mode (allocator key) options books return before the strategy prestamp and carry no options reason, and the single-key page still leaves both basis toggles available (the pinned "265 KEPT RESIDUAL" test). Both are recorded residuals, not silent: the plan and tests name them.
- **L-9** `*_sample_count` keys are not in `BINANCE_SYNC_FLAG_KEYS`, so the sync never clears them and a stale count stays until the next derive prestamp replaces the column. Same lifetime the old `*_samples` lists had, and the module docstring says so.

## Orchestrator disposition (2026-12-06)

- **WR-01** — fixer round 1.
- **WR-02** — resolved by measurement, no code change. PROD read 2026-12-06 (Supabase MCP, marker query first): 0 `strategy_analytics` rows carrying any of the seven legacy list keys inside `data_quality_flags.last_success_snapshot.flags`, 0 at the top level, 0 carrying `phase2_error` at either level. After this phase every writer stores counts only, so a new snapshot cannot copy a symbol list.
- **SFH-01** — fixer round 1.
- TEST census for the new CHECK (supabase-test MCP, marker first): 0 rows with a server, 0 that would violate, so the TEST apply cannot refuse.

## Round 2 review

**Reviewed:** 2026-12-06 (gsd-code-reviewer, deep, read-only)
**Scope:** fix commits `a1d834cad` (WR-01) and `869574fe5` (SFH-01), then a re-scan of `git diff e45f356f4..HEAD -- . ':!.planning'`.
**Verdict:** no open MEDIUM+. Status set to `clean`.

### Round-1 MEDIUMs

- **WR-01: resolved.**
  - Both Phase-2 arms in `run_sync_trades_job` now store the exception class name only: `job_worker.py:2904` (fills read) and `:3170` (persist failure). The full text stays in the WARNING line directly above each arm.
  - The third assignment (`:2686`) was already class-only (`re-read bound write failed (<class>)`).
  - `existing_flags["phase2_error"]` at `:3540` is the only writer. Its clear is at `:3561`.
  - Readers, from `git grep -n phase2_error -- ':!.planning'` and `git grep phase2_fill_ingestion_failed` outside `analytics-service`: there is no TypeScript, SQL, edge-function, e2e or docs reader of `phase2_error` or `phase2_fill_ingestion_failed`. Only `CHANGELOG.md` prose names the second one. The "admin health card" the comments mention has no reader by name, so nothing parsed the old free text and nothing breaks.
  - The only tests that pinned the old text were the two the fixer updated (`test_job_worker.py:4384`, `test_nullanchor_bound.py`). The two `"re-read bound write failed" in ...` asserts still hold, because that branch was not changed.
- **WR-02: disposition accepted.** There is no code change and I could not re-measure (no database access). One residual: the PROD census (0 rows, nested and top-level, plus 0 `phase2_error` rows) is a point-in-time read taken BEFORE deploy. Pre-265 writers keep running until the deploy, so re-run the same census once after deploy. It is recorded here, not as a finding.
- **SFH-01: resolved.** I traced every path the brief named.
  - **Success path:** `_prestamp_flags` is built fresh as `{"csv_source": True}` and REPLACES the column (`job_worker.py` near `:13398`). `mtm_degrade_reason` is set only under `if mtm_attempted: if mtm_gated_reason is not None` (`:13445-13446`). A succeeded pass therefore writes no degrade key.
  - **CSV run after the derive:** it reads `existing_flags` from the database AFTER the prestamp (`analytics_runner.py:2125`), so it cannot pick up a degrade key from an earlier run.
  - **What sets `mtm_gated_reason`:** only four degrade sites, all with `mtm_returns`/metrics `None` (`:8759`, `:8798`, `:8846`, `:13282`). The local starts at `None` per call (`:7311`). So no degrade key can sit beside an available MTM object.
  - **CSV wholesale rebuild:** carries the key present-only, under the same `not _was_composite` exclusion as `mtm_gated_reason` (`analytics_runner.py:2370-2372`).
  - **Composite to single:** the key is excluded by `_was_composite`, and the fixer's neuter proof shows the test bites.
  - **Single to composite:** the stitch pops the key unconditionally (`job_worker.py:17066`), before either branch of the `mtm_gated_reason` handling.
  - **Symmetry:** every Python site that handles `mtm_gated_reason` by name is one of these three (prestamp, CSV carry, stitch), and each now handles `mtm_degrade_reason` the same way. No site clears the gate reason and leaves the degrade key behind.
  - **Load-and-write-back writers** (the sync's `_stamp_phase2_flags`): they carry the whole stored object, so both keys move together.
  - **Failure and snapshot:** `_last_success_snapshot` deep-copies the whole flags, so the pair stays together in the snapshot. With `effectiveFlags.source === "snapshot"` or in flight, `basisInFlight` is true and `readSingleKeyBasisOpts` builds NO gate (`composite-read-path.ts:1055-1068`), so the snapshot's degrade key is never shown as copy.
  - **TypeScript precedence `degradeReason ?? reason`:**
    - It cannot un-withhold. Every withhold reader keys on `mtm_gated_reason` by name: `headline-basis.ts:156`, `figure-record-scalars.ts:71`, `queries.ts:438/1149/1639/2482/6603`, Compare `page.tsx:112/172`, recommendations `page.tsx:340`, and the returns route `:575`. None of them reads `mtmGate.reason` or the new key. The fixer's `headline-basis.test.ts` pin also holds.
    - It cannot show degrade copy over a fine headline. The copy and tone render only under `!inUsd && !mtmAvailable` (`FactsheetView.tsx:3351-3363`), and the degrade key exists only when the MTM object is missing.
    - `FactsheetView.tsx:3380` (whether the smoothed line shows) still reads `reason`, which stays `unsmoothed_options_book`.
    - A degrade key with no gate reason cannot be written. Even if one were, the early return at `composite-read-path.ts:878` ignores it.
    - The composite gate (`composite-read-path.ts:541-543`) never carries `degradeReason`.
    - The headline withhold has its own copy in `MetricsColumn` (`headlineWithheldCause === "options_cash_wallet"`). Showing degrade copy on the toggle therefore does not hide the withhold explanation.

### Re-scan of the full phase diff

I found nothing new at MEDIUM+. I re-read these hunks:

- `binance_sync_flags.py`, `closed_sets.py`, `routers/exchange.py` and `analytics_runner.py`;
- the `job_worker.py` stamp site, the legacy-list drop and the 251 ERROR arm;
- `wizardErrors.ts` (the verdict row, the copy and the dialog route membership);
- the migration and its rollback (the rollback has a presence precondition, `lock_timeout` and a catalogue-only verify);
- the non-fix `composite-read-path.ts` hunk, which is a comment only.

### Verification I ran (no database, no Docker)

- `pytest tests/test_sync_trades_store_truth.py tests/test_job_worker.py tests/test_nullanchor_bound.py tests/test_mtm_single_key.py tests/test_csv_analytics_runner.py tests/test_stitch_composite_job.py` (from `analytics-service/`): `571 passed, 1 skipped`.
- `npx vitest run src/lib/factsheet/composite-read-path.test.ts src/lib/factsheet/headline-basis.test.ts src/app/factsheet/[id]/v2/basis-context.test.tsx src/lib/factsheet/composite-read-path.headline-basis.test.ts src/__tests__/options-cash-wallet-withhold.census.test.ts`: `396 passed`.
- `npx vitest run src/lib/factsheet/compute.conventions.test.ts`: 2 failed (fixtures B and C). This is a last-digit float difference in `skew` (`0.036844507138639` against `0.036844507138638946`). Neither the test nor `compute.ts` is in the phase diff, so it is pre-existing and runtime-dependent, not a finding.

### LOW / INFO (recorded here only, per TODOS rule a)

- **R2-L1** `phase2_error` loses the distinctions between causes that share a class. The Bybit deadline stop and the read-budget stop both read `BybitTradeWindowIncomplete`, and every static `BybitPositionReadRefused` reason reads `BybitPositionReadRefused`. No reader exists, and the operator log keeps the text.
- **R2-I1** The `services/positions.py:51-53` docstring still says `str(exc)` "can reach ... the stored `phase2_error_message`". After WR-01 it reaches the log only. The comment is stale but harmless.
- **R2-I2** On a row that is `failed` but not served from the snapshot, the MTM toggle can show a transient degrade cause ("will be retried on the next data refresh") from the last derive. That matches pre-265 behaviour exactly, when `mtm_gated_reason` held the degrade reason itself, so the fix introduced no regression.

_Round 2 reviewed: 2026-12-06_
_Reviewer: Claude (gsd-code-reviewer)_

## Silent-failure hunt round 2

**Scope:** fix commits `a1d834cad` (WR-01) and `869574fe5` (SFH-01), read-only, no database, no Docker. I traced writers and readers of `phase2_error`, `mtm_gated_reason` and `mtm_degrade_reason` across `analytics-service/`, `src/`, `supabase/`, `scripts/` and `e2e/`, and read the new tests for vacuity. I did not re-run the suites; round 2 above ran them (571 and 396 passed).

**Verdict:** no open MEDIUM+. The status stays `clean`.

### Round-1 SFH-01: resolved

The cause is no longer erased. It is persisted in a second fixed-constant key, `mtm_degrade_reason`, set only inside `if mtm_attempted: if mtm_gated_reason is not None` (`job_worker.py:13445-13446`). `mtm_gated_reason` still carries `unsmoothed_options_book`, so Phase 252's strict-equality withhold is unchanged.

Every writer of `data_quality_flags` that handles `mtm_gated_reason` by name now handles the new key identically. The census of those sites is `git grep mtm_gated_reason` outside tests and `.planning`:
- **Derive prestamp** (fresh dict, so a later success carries no degrade key; the by-basis column rides the same payload, so the key and the MTM object cannot disagree).
- **CSV finalizer** (`analytics_runner.py:2364-2372`, present-only, same `not _was_composite` exclusion).
- **Composite stitch** (`job_worker.py:17066`, unconditional pop before either branch).
- No SQL, RPC, route or edge function carries or clears `mtm_gated_reason`: `supabase/` and `scripts/` have no hit, and the `keys/sync` route only names it in a comment about a composite-only guard. So no site clears one key and leaves the other.

### WR-01: resolved, no sibling left

Both Phase-2 arms store the class name (`job_worker.py:2904`, `:3170`). The third assignment (`:2686`) was already class-only. I looked for sibling free-text writers into the same column (`_flags[...] = str(...)` and `[:N]` slices in `job_worker.py` and `analytics_runner.py`) and found none: the only other `*_error` key is the constant `sibling_kinds_error`. The new tests drive the real handler with a symbol-bearing exception, assert equality on the class name, assert no planted string anywhere in the upserted flags, and assert the symbol is still in the operator log. The RED output in 265-REVIEW-FIX.md shows they bit.

### New findings

None at MEDIUM or above. Probes that came back clean:

- **Stale key surviving a path:** the sync's load-and-write-back carries both keys together. A stale write-back that restores a degrade key beside a fresh MTM object is harmless, because the copy and tone render only under `!mtmAvailable` (`FactsheetView.tsx:3128-3140`), and `mtmAvailable` comes from the stored by-basis object, not from the flags.
- **Degrade text shown when it should not be:** `readSingleKeyBasisOpts` builds no gate while the basis is in flight or served from a snapshot (`composite-read-path.ts:1052-1068`), and the composite gate (`:541-543`) never reads `degradeReason`. The only consumer of `mtmGate.degradeReason` is `FactsheetView.tsx:3129` and `:3140`. `build-payload.ts:1167` passes `mtmGate` through as a whole object, so the new field is not dropped by a re-construction, and no payload schema or SQL projection lists the keys.
- **Failure becoming success-shaped:** a degraded pass still withholds. No withhold reader reads the new key (`headline-basis.ts:156`, `figure-record-scalars.ts:71`, the `queries.ts` call sites and `returns/route.ts:575` all key on `mtm_gated_reason`). The pin in `headline-basis.test.ts` is a regression pin that passes on old code by design, as the fix report says.
- **Vacuous tests:**
  - The 13 Python RED arms, the stitch test and the two TypeScript arms were shown RED on the old code.
  - `test_mtm_degrade_reason_dropped_on_composite_to_single` passes on old code and was proven by a neuter (byte backup, restored).
  - `test_sc4_cash_parity_mtm_degraded` uses `pop(key, None) == constant`, so it requires presence.
  - The "byte-identical without a cause" and "ignores a non-string" gate tests are regression pins and cannot be RED gates; that is fine.

### LOW / INFO (recorded here only, per TODOS rule a)

- **SFH-R2-L1** `degradeReason ?? reason` has no fall-through for an unrecognised degrade string. A future Python `MTM_REASON_*` constant stamped as a degrade cause without a matching TypeScript case would render the generic "Mark-to-market unavailable for this strategy." and drop the cash-wallet withhold sentence from the toggle copy. The headline withhold itself is unaffected (it has its own copy in `MetricsColumn`). I did not verify whether a Python-to-TypeScript vocabulary parity test already covers the four degrade constants, so treat it as unconfirmed. Safer shape: fall back to `reason` when `degradeReason` hits the `default` arm.
- **SFH-R2-L2** On a degraded single-key options book the toggle's disabled copy no longer says the cash-wallet headline is withheld; that sentence now lives only in the headline's own cause copy. Round 2 confirmed that copy renders. If the founder wants the toggle to say both, that is a copy decision, not a defect.
- **SFH-R2-L3** The superseded-reason WARNING is still the only record in the operator log if `mtm_degrade_reason` is later cleared by a wholesale prestamp. That is by design (the key describes the current pass) and matches the old lifetime of `mtm_gated_reason`.
- **SFH-R2-I1** `positions.py:51-53` and the R2-I1 note above already record the stale `phase2_error_message` docstring; nothing new.

_Silent-failure hunt round 2: 2026-12-06_
_Hunter: Claude (silent-failure-hunter)_
