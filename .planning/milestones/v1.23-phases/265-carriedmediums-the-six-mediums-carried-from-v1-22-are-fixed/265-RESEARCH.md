# Phase 265: CARRIEDMEDIUMS - Research

**Researched:** 2026-12-06
**Domain:** six independent MEDIUM carry-overs in a mixed stack (Postgres migrations and SQL gates, FastAPI analytics worker, Next.js wizard copy)
**Confidence:** HIGH on code seams and census surface (every anchor opened this session); MEDIUM on the two PENDING rulings (research covers both branches, the founder picks)

<user_constraints>
## User Constraints (from CONTEXT.md)

### Locked Decisions

### MT5 server mismatch (`[225-MT5-SERVER-MISMATCH-TRANSIENT-COPY]`)
- PENDING FOUNDER RULING (asked 2026-12-06 through the orchestrator). Recommended: a new distinct, still-retryable code whose copy says the broker reported a different server name than the one entered and asks the user to check it; the worker resync keeps the transient disposition but its failure message names the server mismatch. Alternatives: permanent `MT5_WRONG_SERVER`; or keep the transient answer and close by ruling.

### Symbol lists on the public flags (`[253-BINANCE-SYMBOLS-ON-PUBLIC-FLAGS]`)
- PENDING FOUNDER RULING (asked 2026-12-06). Recommended: the public row carries a count per key, the symbol names go to the operator log only, no migration. Alternatives: an owner-only table for the names; revoking anon SELECT on the column.
- Measured 2026-12-06 (PROD, Supabase MCP, marker query first): 0 Binance `api_keys` rows; 0 `strategy_analytics` rows carrying any of `binance_partial_symbols`, `binance_unlisted_symbols`, `binance_page_cap_symbols`, `binance_untimed_page_symbols`, `binance_deadline_symbols`, `fee_currency_mismatch_samples`, `unknown_trade_side_samples`. So nothing is exposed today and no PROD row needs rewriting. `fee_currency_mismatch_samples` and `unknown_trade_side_samples` are written for every venue, not only Binance.

### Account index normalisation (`[225-VENUE-SERVER-NORMALISED-CHECK]`)
- A CHECK constraint on `public.api_keys`: `venue_server IS NULL OR venue_server = lower(btrim(venue_server, E' \t\r\n'))` (the planner may pin `lower()` to `COLLATE "C"` so the check is collation-independent; broker servers are ASCII). Not an index-expression rebuild. — **Reversibility:** costly — a migration that auto-applies TEST then PROD on merge; undoing it is a second migration. Measured 2026-12-06 (PROD, MCP, marker first): 11 rows with a server, 0 non-normalised, 0 non-ASCII, database collation `en_US.UTF-8`.
- The migration carries no data-reading `DO` guard (`scripts/lint-migration-data-dependence.mjs`); a CHECK validates existing rows itself. A down file goes beside it, as the house does.
- A new `supabase/tests` arm proves a non-normalised write is refused, RED under the constraint's removal.

### Single-key Deribit options book (`[252-SINGLEKEY-OPTIONS-CASH]`)
- When the single-key derive sees option activity (`_completeness.has_option_activity is True`), it stamps `mtm_gated_reason = "unsmoothed_options_book"` (`MTM_REASON_OPTIONS`, the composite's own constant) on the cash-headline row, so Phase 252's existing withhold (`isOptionsCashWalletBook`) reaches it. Same mapping as `mark_to_market_available` for composites. No single-key smoothed promotion (Phase 252's promotion criteria exist for composites only). — **Reversibility:** costly — changes what a published single-key options strategy shows; PROD has none today (re-measured 2026-12-06, MCP, marker first: 0 non-composite strategies on a Deribit key). The remedy for any series it touches is a re-derive, never a backfill `UPDATE`.

### Decided autonomously
- [Swap lock-set pin] Q: "How is the `OR account_shared_with_api_key_id = p_old_holder` lock clause pinned?" → Selected: "A static arm in `supabase/tests/test_swap_account_slot.sql` reading the comment-stripped function source (lint rule R2) and asserting the clause sits inside the `FOR UPDATE` lock query, with a `RED-UNDER` annotation the mutation runner bites" — test-only, deleting the arm undoes it.
- [Flag write failure log] Q: "What does the failed `data_quality_flags` upsert log?" → Selected: "ERROR level (or `logger.exception`), says `data_quality_flags`, names `phase1_read_refused`, `phase1_failed` and the owned keys written or cleared, key names only, no venue text; the outcome is unchanged" — a log line, local to one `except` arm.
- [Gates] Q: "How is PROOF-01 shown?" → Selected: "Every new or changed gate is shown RED on a neutered copy with its arm named, restored from a byte backup (cp, cmp), then GREEN; recorded verbatim in the plan SUMMARY" — process only.
- [Shipping] Q: "One PR or several?" → Selected: "The planner decides; a migration-carrying change may ship in its own PR so its TEST-then-PROD apply and re-dump stay isolated" — PR boundaries are cheap to change before push.

### Claude's Discretion
- Plan split and wave layout across the six entries.
- Exact test names and fixture shapes.

### Deferred Ideas (OUT OF SCOPE)
None — discussion stayed within phase scope.
</user_constraints>

<phase_requirements>
## Phase Requirements

No requirement IDs are mapped (carried `TODOS.md` MEDIUMs; ROADMAP `**Requirements**: none mapped`). The two success criteria of ROADMAP "### Phase 265" are the contract: (1) each of the six entries is fixed with a test RED on the pre-fix code (PROOF-01) or carries a dated founder ruling that closes it; (2) each closed entry is deleted from `TODOS.md` in the shipping PR and named in its CHANGELOG entry (TODOS rule b).
</phase_requirements>

## Summary

The six entries are independent and every seam was found at HEAD (`334ea1bbd`, VERSION `0.133.137.3`). Four are small and local: the swap lock-set static arm (test-only, one new arm in an existing file), the flag-write failure log (one `except` arm plus one new fake parameter in an existing handler harness), the venue_server CHECK (one migration, one down file, one new arm in an existing gate file) and the single-key options stamp (one seam at the prestamp, plus about ten existing pins that must move). Two carry a founder fork (MT5 mismatch copy, symbol lists) and are researched on both branches below.

Four findings change the plan shape and are not in CONTEXT:

1. **The new CHECK is named FIRST for blank values, which breaks two existing arms.** Postgres evaluates CHECK constraints in name order. A constraint called `api_keys_venue_server_normalised` sorts before `api_keys_venue_server_valid`, so `'   '` and `E'\t\r\n'` would be refused BY THE NEW constraint, and the existing arms `6v-check-blank` and `6v-check-ws` (which assert the constraint NAME `api_keys_venue_server_valid`) would go RED. Measured on a scratch local PG16 cluster (output in the CHECK section). Name the new one so it sorts after `_valid`, or make it disjoint from the blank case.
2. **The MT5 "worker half" is mostly already true.** In `process_key_long` the propagated `Mt5ServerMismatchError` falls to `classify_exception`'s catch-all and persists `("unknown", str(exc))`, whose fixed text already says "...on another broker server". `get_user_compute_jobs` redacts `last_error` to NULL for every caller (`src/lib/compute-state.ts:130-131`, `src/app/api/strategies/[id]/sync-progress/route.ts` header), so the message is operator-only `[VERIFIED: opened]`. The user-facing lie is only the wizard validate answer (`NETWORK_UNAVAILABLE`, "try again"). Also: the bracket refuses when the broker reports NO server (None, empty, blank) as well as a different one, so copy that says "the broker reported a different server name" is slightly narrower than the fact.
3. **The single-key options stamp must override the MTM degrade reasons, or the withhold is skipped on exactly the degraded books.** `isOptionsCashWalletReason` is strict equality on one string. The existing single-key degrade stamps (`mtm_summary_coverage_incomplete`, anchor race, timeout, ...) occupy the same slot. Fourteen assertion sites in `tests/test_mtm_single_key.py` (about twelve tests, listed in Entry 6) assert those reasons or the "success path carries no reason" fact; they move with the fix.

4. **MT5 option A reaches the wizard connect step and the rotate-secret dialog as a full card, but the two dashboard key forms get only the Python detail sentence** (a recoverable 424 is `recognised: false` in `recogniseValidateAndEncryptCode`, the same treatment `MT5_SERVER_UNKNOWN` has). That is a plan-level decision, detailed in Entry 1.

**Primary recommendation:** ship as two PRs. PR-A carries the migration, its down file and both SQL gate changes (the new CHECK arm and the swap lock-set arm, which share the same census edits), isolated so the TEST-then-PROD apply and the baseline re-dump stay clean. PR-B carries all analytics and TypeScript changes (MT5 code, flag log, symbol counts, single-key stamp). The swap arm can ride PR-B instead if the founder prefers PR-A to be migration-only; it needs no migration. Every new or changed gate is shown RED on a neutered copy per the PROOF-01 process. Re-measure every census number from the runner at the head SHA; none is restated here as a constant.

## Architectural Responsibility Map

| Capability | Primary Tier | Secondary Tier | Rationale |
|------------|-------------|----------------|-----------|
| MT5 mismatch wire code and copy | API / Backend (`routers/exchange.py` emits the code) | Browser / Client (`wizardErrors.ts` maps code to card) | The router owns the disposition; the wizard owns only wording, and resolves the table BEFORE its substring cascade |
| MT5 resync failure text | API / Backend (worker `classify_exception`) | - | `last_error` is operator-only (`sync-progress` redacts it) |
| venue_server normal form | Database / Storage (CHECK) | API / Backend (normalisers keep writing normal form) | The CHECK is the backstop for a future writer that skips the normaliser |
| swap lock-set pin | Database / Storage (SQL gate) | - | Test-only; the function is already correct |
| flag-write failure log | API / Backend (`run_sync_trades_job`) | - | One `except` arm |
| symbol lists on the public row | API / Backend (the single stamp site in `run_sync_trades_job`) | Database / Storage (column grant is the exposure, unchanged under option A) | Anon reads the column through `analytics_read` plus a column grant; the fix is what the writer stores |
| single-key options withhold | API / Backend (derive prestamp stamps the reason) | Frontend Server (SSR readers already withhold on the reason) | Every TypeScript reader already keys on `mtm_gated_reason`; only the producer is missing |

## Standard Stack

No new packages. Everything uses what the repo already pins; the Package Legitimacy Gate is not triggered.

### Core
| Component | Version / identity | Purpose | Why standard |
|-----------|--------------------|---------|--------------|
| pytest (analytics-service) | 9.0.2 local, CI Python 3.12 | handler and router tests | `[VERIFIED: local run]` `tests/test_binance_sync_flags.py` printed `88 passed in 13.57s` from `analytics-service/` |
| mypy strict | 2.0.0 local | `mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py` | `[VERIFIED: .github/workflows/ci.yml:4740]` |
| vitest | not installed in this worktree (`node_modules` absent) | wizardErrors, rosters, invariants | install or link before any TS gate runs (see Environment Availability) |
| SQL gates (`supabase/tests/test_*.sql`) | RAISE `TEST FAILED (<arm>)`, `RED-UNDER` + `RED-UNDER-M` twins | DB assertions | `[VERIFIED: supabase/tests/test_swap_account_slot.sql header]` the only DB assertion form that runs in CI |
| mutation runner | `scripts/mutation-runner/run.mjs` | proves a gate arm bites | `[VERIFIED: scripts/mutation-runner/GRAMMAR.md]` |
| local PG for probes | `/opt/homebrew/opt/postgresql@16/bin` | scratch-cluster probes (done this session, torn down) | no Docker needed |

### Alternatives Considered
| Instead of | Could Use | Tradeoff |
|------------|-----------|----------|
| Count keys on the public row (A) | owner-only table (B) | new table + RLS + migration + reviewers, far larger surface, still needs a count or boolean on the public row for the quiet-prefix logic |
| Count keys (A) | revoke anon SELECT on `data_quality_flags` (C) | breaks every anon-rendered page: see "Option C" below |
| New distinct recoverable MT5 code | permanent `MT5_WRONG_SERVER` | permanent answer blames the user for a correct input in the unmeasured aliasing case the original review named |

**Installation:** none. `npm install` (or a `node_modules` link from the main checkout, read-only) is needed before vitest.

## Package Legitimacy Audit

No external packages are installed by this phase. **Packages removed due to SLOP:** none. **Packages flagged SUS:** none.

## Architecture Patterns

### System Architecture Diagram

```
MT5 connect (wizard)                         MT5 resync (worker)
  POST /api/validate-key                       process_key_long -> Mt5Adapter.validate
        |                                              |
  run_probe: login -> account_info -> assert_expected_login -> assert_expected_server
        |                                              |
   Mt5ServerMismatchError  (subclass of Mt5AccountMismatchError, fixed message)
        |                                              |
  routers/exchange.py                          adapter re-raises untouched
  except Mt5AccountMismatchError               (probe_disqualified = probe_server_mismatch)
   isinstance(exc, Mt5ServerMismatchError)             |
        |                                      classify_exception catch-all
  TODAY: 424 NETWORK_UNAVAILABLE                ("unknown", str(exc))  -> compute_jobs.last_error (admin only)
  FIX A: 424 <new code>, recoverable
        |
  wizardErrors.ts VENUE_WIRE_CODE_TO_VERDICT -> KEY_<new> card (resolved BEFORE the substring cascade)

sync_trades (every venue)                    derive_broker_dailies (single key, strategy mode)
  fetch_raw_trades -> _record_dq_flag lists     has_option_activity True and not is_key_mode and cash headline
  (in-process, capped 64, truthiness only)             |
        |                                       MTM second pass (success or degrade) -> mtm_gated_reason
  get_and_clear_last_dq_flags -> exchange_dq_flags      |
        |                                       _prestamp_flags["mtm_gated_reason"]   <- FIX: options reason
  existing_flags.update(...)   <- FIX A: map lists to counts here, log names
        |                                       run_csv_strategy_analytics carries _mtm_reason (not composite)
  upsert strategy_analytics.data_quality_flags          |
  (anon SELECT column grant + analytics_read)   headlineVerdict/isOptionsCashWalletBook -> withheld
```

### Recommended Project Structure
```
supabase/migrations/<ts>_api_keys_venue_server_normal_form.sql      # CHECK (new, > 20261202160000)
supabase/migrations/down/<ts>-rollback.sql                           # house down file
supabase/tests/test_api_keys_venue_identity_uniq.sql                # +1 arm beside 6v-check-blank / 6v-check-ws
supabase/tests/test_swap_account_slot.sql                           # +1 static arm
analytics-service/services/closed_sets.py                           # new detail (option A of MT5)
analytics-service/routers/exchange.py                               # the mismatch arm
analytics-service/services/job_worker.py                            # flag-write log, count mapping, options stamp
analytics-service/services/binance_sync_flags.py                    # allowlist + shape (option A of symbols)
src/lib/wizardErrors.ts                                             # code, card, wire row, rotate roster
```

### Pattern 1: the nearest MT5 precedent is `KEY_MT5_SERVER_UNKNOWN` (recoverable 424), not `KEY_MT5_SIGN_IN_REFUSED`
**What:** model the new code on the recoverable 424 precedent. `SIGN_IN_REFUSED` is non-recoverable and needed a special named-424 recogniser arm in `recogniseValidateAndEncryptCode`; a recoverable code does not.
**When to use:** MT5 option A (recommended).
**Touch list**, each opened this session (`[VERIFIED: path]`):

| # | Where | What moves |
|---|-------|-----------|
| 1 | `analytics-service/services/closed_sets.py` (`MT5_SERVER_UNKNOWN_DETAIL` is at 105-108, the model) | a new `MT5_SERVER_MISMATCH_DETAIL` constant. The detail must hit NO substring-cascade needle |
| 2 | `analytics-service/routers/exchange.py` `except Mt5AccountMismatchError` (arm at 992; `isinstance(exc, Mt5ServerMismatchError)` branch at 994) | the server branch raises its own `VenueTransientHTTPException(status_code=424, code=<new>, detail=<new>, recoverable=True)`. `trace.outcome = "transient_server_mismatch"` and `probe_disqualified = "probe_server_mismatch"` stay |
| 3 | `analytics-service/services/ingestion/mt5.py` `except Mt5AccountMismatchError` (409-419) | NO change under option A: it propagates the original exception untouched, which `test_ingestion_mt5.py` pins (`type(excinfo.value) is Mt5ServerMismatchError`) |
| 4 | `analytics-service/services/job_worker.py` `classify_exception` (catch-all returns at 1600 and 1603) | optional: an `isinstance(exc, Mt5ServerMismatchError)` arm returning `("transient", <fixed text>)`. The existing text is already fixed and names the server; today's disposition is `unknown`, which also retries |
| 5 | `src/lib/wizardErrors.ts` | union member (precedent `"KEY_MT5_SERVER_UNKNOWN"` at 147), copy card (precedent 2095), wire row in `VENUE_WIRE_CODE_TO_VERDICT` (precedent `["MT5_SERVER_UNKNOWN", { code: "KEY_MT5_SERVER_UNKNOWN", status: 424 }],` at 5530), rotate-secret roster entry (precedent 6738) |
| 6 | process_key permanence plumbing (`tests/test_process_key_permanence_plumbing.py`) | NO change under option A: the adapter raises, it never returns a `ValidationResult`. It moves only under option B (see below) |

**Census and test surface that moves under A** (all `[VERIFIED: opened]`):
- `analytics-service/tests/fixtures/validate_key_venue_transient_contract.json`: a new `cases` entry (site `C8` is the precedent, `trigger: mt5_server_unknown`) and `EXPECTED_FIXTURE_TRIGGERS` in `tests/test_validate_key_venue_transient.py` (asserted equal to the fixture's trigger set, so a missing or extra case fails by name). A wire test drives it through the real `main.app` stack with the existing `_arrange_mt5` helper and `_assert_flat_venue_body`.
- `tests/lib/validate-key-venue-transient-parity.test.ts`: `TOTAL_CASES = 19`, `DISTINCT_WIRE_CODES = 12`, `NON_RECOVERABLE_WIRE_CASES = 4`, `NON_RECOVERABLE_WIRE_CODES = 3` at HEAD. A recoverable code moves the first two (+1 each) and neither non-recoverable count. Read each off its own guard failure message ("expected 20 to be 19"), never from this paragraph.
- `src/lib/wizardKeyRosters.test.ts`: `FROZEN_CREATE_WITH_KEY_215` and `FROZEN_ADD_KEY_215` each carry `"KEY_MT5_SERVER_UNKNOWN"`; the new code is inserted in sorted position in both (the SIGN_IN_REFUSED note says the vacuity floors did not move).
- `src/lib/seam-venue-vocabulary.invariant.test.ts`: the hand-typed emitter roster (precedent `"MT5_SERVER_UNKNOWN"` at 842) and the floor arithmetic `0.6 x measured codes, floored` (read the measured count off the set-equality assertion's own failure).
- `src/lib/dialog-envelope.invariant.test.ts` (precedent at 874), `src/components/strategy/UpdateMt5SecretDialog.test.tsx` (precedent 291: recognised-not-UNKNOWN and hides the connect-surface bullets), `src/app/(dashboard)/strategies/new/wizard/steps/MultiKeyConnectStep.test.tsx` (precedent 345).
- `analytics-service/tests/test_raw_5xx_census.py` `EXPECTED_SUBCLASS_CONSTRUCTION_SITES = 28` at HEAD. If the arm's single shared `raise` is split into one `raise` per branch the count moves +1 with a dated comment line; if one `raise` computes `code`/`detail` per branch it does not. Pick one and say which in the plan.
- `analytics-service/tests/test_mt5_server_known.py`: add the new detail to the cascade-needle sweep (`_CASCADE_NEEDLES`, sibling tests `test_sign_in_refused_detail_collides_with_no_cascade_needle`). Needles include `broker server`, `master password`, `timeout`, `rate`, `probe`; the wording "the broker reported a different server name" avoids them but the sweep decides.
- `analytics-service/docs/STATUS_CONTRACT.md` (row S-29 is the `MT5_SERVER_UNKNOWN` model) gets a row for the new code.

**Which surfaces get the new card under A, and which do not** (`[VERIFIED: opened]` `src/app/api/keys/validate-and-encrypt/route.ts` 1226-1290 and `recogniseValidateAndEncryptCode`, `wizardErrors.ts` 6960-7020):
| Surface | Path | What the user sees |
|---------|------|--------------------|
| Wizard connect (`create-with-key`, composite add-key) | `classifyKeyValidationError(err)` reads `err.seamCode` and resolves `VENUE_WIRE_CODE_TO_VERDICT` before the substring cascade | the full `KEY_<new>` card (title, cause, fix, actions) |
| Rotate-secret dialog | the code reaches the route through `seamCode`; membership in the rotate roster (the `"KEY_MT5_SERVER_UNKNOWN"` entry at `wizardErrors.ts:6738` is the model) decides recognition | the card, with connect-surface bullets hidden by `fixRequires` |
| Dashboard key forms (`StrategyForm`, `AllocatorExchangeManager`) via `keys/validate-and-encrypt` | the route forwards `code: err.seamCode` and `error: err.message` (the Python detail) for an upstream 4xx; `recogniseValidateAndEncryptCode` keeps only status-400 verdict rows plus the one named 424 `MT5_SIGN_IN_REFUSED`, so a recoverable 424 answers `recognised: false` and the form keeps the route's own curated `error` sentence as the cause | the Python `detail` sentence in the generic shell (the same treatment `MT5_SERVER_UNKNOWN` and `MT5_TERMINAL_BUSY` get today); for a RECOVERABLE code a retry-shaped shell over an honest sentence is coherent, which is why `SIGN_IN_REFUSED` (non-recoverable) needed the named arm and this code does not |
Consequences for the plan: the Python `MT5_SERVER_MISMATCH_DETAIL` is user-facing text on the dashboard forms, so it must read well on its own and must pass the cascade-needle sweep; the two dashboard forms do NOT get the card, only the sentence. That is an explicit plan decision (accept, as for `SERVER_UNKNOWN`, or add a named 424 arm like `SIGN_IN_REFUSED`'s, which moves `src/app/api/keys/validate-and-encrypt/route.test.ts`, `StrategyForm.test.tsx` and `AllocatorExchangeManager.test.tsx`; the SIGN_IN_REFUSED file list in the repo shows those tests moved last time).

**Venue semantics for this entry** come from the MQL5 pages cited in the `mt5_probe.py::assert_expected_server` docstring (`mt5login_py`: `server` optional, "the last used server is applied automatically"; `mt5accountinfo_py`: `login` and `server` fields; `mt5initialize_py`: silent on an already-connected terminal). I did not re-fetch them: the claim that matters (the docs do not say what a terminal that already holds the login on another server answers) is the repo's own cited reading, `[CITED: services/mt5_probe.py docstring]`, and the whole entry turns on that gap staying unmeasured.

**Existing pins that assert the transient answer and must move (A and B)** `[VERIFIED: opened]`:
- `analytics-service/tests/test_mt5_validate.py::test_mt5_session_on_another_server_fails_closed_transient` (line 1128): asserts `status_code == 424`, `detail == NETWORK_ERROR_DETAIL`. Under A the detail becomes the new one; keep `!= AUTH_FAILED_DETAIL`, `!= MT5_WRONG_SERVER_DETAIL`, `order_check` not called.
- `tests/test_mt5_validate_parity.py::test_a_session_on_another_server_is_refused_the_same_way_on_both_paths` (915): the router half asserts 424 and `!= MT5_WRONG_SERVER_DETAIL`; the adapter half asserts the original exception, unchanged under A.
- `tests/test_mt5_validation_park.py::test_a_server_mismatch_is_its_own_cause_on_the_wizard_path` (586): `outcomes == ["transient_server_mismatch"]` and the park cause `probe_server_mismatch`; unchanged under A (do not rename the trace outcome or the park cause).
- `tests/test_ingestion_mt5.py` (451 and the `another`/`none`/`empty`/`blank` parametrisation): `Mt5ServerMismatchError` for a session reporting a different server, none, empty or blank. This is the fact the copy must not over-state: **a missing server is a mismatch too**.
- `tests/test_mt5_read.py`, `tests/test_mt5_sync_path.py`, `tests/test_mt5_derive_branch.py`, `tests/test_allocator_positions.py`: the poll and derive arms (`logger.error(... "mt5 server bracket refused the terminal session")`) stay transient by design; they are not validation answers. Do not touch them under A.

### Pattern 2: static source arm for a function body (swap lock set)
**What:** read the function with `regexp_replace(pg_get_functiondef(oid), '--[^\n]*', '', 'g')` so a comment cannot satisfy the match (lint rule R2), then assert the clause is inside the one `FOR UPDATE` query.
**Precedents** `[VERIFIED: opened]`: `supabase/tests/test_compute_job_seed_hold.sql:333` (`v_def := regexp_replace(pg_get_functiondef(v_oid), '--[^\n]*', '', 'g');` then `!~`), `supabase/tests/test_compute_job_metadata_merge.sql:546` (strips block comments too).
**Lint:** `scripts/lint-sql-gates.mjs` rule `R2-functiondef-comment-strip` flags a `pg_get_functiondef` result matched by `~ ~* !~ !~* LIKE ILIKE` without that wrapper; `isCommentStripped` requires `regexp_replace(` immediately around the call and the pattern to contain `'--`. Write the wrapper in exactly that shape.
**Anchor in the migration** `[VERIFIED: supabase/migrations/20261123180100_swap_account_slot.sql:150]`:
```
     WHERE id IN (p_new_key, p_old_holder)
        OR account_shared_with_api_key_id = p_old_holder
     ORDER BY id
       FOR UPDATE
```
`grep -n "account_shared_with_api_key_id = p_old_holder"` on the migration finds three lines (150, 253, 273); only 150 is preceded by `OR`, so `find: "OR account_shared_with_api_key_id = p_old_holder"` has `occurrences: 1`. Lines 253 and 273 are `WHERE d.account_...` and `WHERE account_...` (the re-point UPDATE and its sibling), which a regex that does not anchor on the lock query would also match: **the arm's pattern must span `IN (p_new_key, p_old_holder) ... OR account_shared_with_api_key_id = p_old_holder ... ORDER BY id ... FOR UPDATE` with `\s+` between tokens**, or it passes with the clause deleted.
**Mutation:** `RED-UNDER-M` is a byte `edit` of the migration copy, the same grammar as the file's 24 existing twins (example: `{"arm":"SWAP-ok","apply":[{"kind":"edit","file":"supabase/migrations/20261123180100_swap_account_slot.sql","find":"SET venue_account_id = v_login,","replace":"SET venue_account_id = NULL,","occurrences":1}]}`). Removing the clause leaves every behavioural arm green (one session), so the new arm is the only RED, which satisfies "first failure names the arm".
**Header edit:** the file header currently says "The lock order (two swaps on sibling duplicates of one holder) is argued in the migration header and is not driven here: the lane runs one session." That sentence becomes partly false; reword it to say the clause is pinned statically and the two-session interleaving is still not driven.

### Pattern 3: the anon-read gate in the repo's style
The closest existing gate is `supabase/tests/test_strategy_analytics_anon_grants.sql` `[VERIFIED: opened]`: catalogue arms via `has_column_privilege` plus one behavioural probe `SET LOCAL ROLE anon; ... RESET ROLE;` (probe results read AFTER `RESET ROLE`, never inside an exception handler, lint rule R1). It proves the **grant layer**. It cannot prove what the Python writer stores. See the symbol-list section for the feasible gate.

### Anti-Patterns to Avoid
- **Restating a census number from prose.** `scripts/mutation-floors.mjs` (`FILES_FLOOR`, `ARMS_FLOOR`, `WAIVED_CEILING`) went stale four times in this repo. Read by symbol, measure with the runner.
- **A `[skip ci]`-family token in any commit or PR text, even to deny it** (CLAUDE.md). Say "the skip trailer".
- **A data-reading `DO` guard in the migration** (`scripts/lint-migration-data-dependence.mjs`, no opt-out marker exists).
- **A new wizard code with no `VENUE_WIRE_CODE_TO_VERDICT` row.** The table resolves before the substring cascade; a minted member without a row is unreachable and the user lands on `UNKNOWN`, whose copy offers a Retry (stated at `wizardErrors.ts` beside the `SIGN_IN_FAILED` row).

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| Normalising a broker server | a new normaliser | `normalise_venue_server` (`analytics-service/services/account_identity.py`) and `normaliseVenueServer` (`src/lib/venue-identity.ts`), both replay `tests/fixtures/venue_server_identity.json` | edge-trim set is exactly space, tab, CR, LF in all three runtimes; the SQL stamp expression is `NULLIF(lower(btrim(p_venue_server, E' \t\r\n')), '')` |
| Reading a function body in a SQL gate | `ILIKE '%...%'` on raw `pg_get_functiondef` | the comment-strip idiom of `test_compute_job_seed_hold.sql:333` | R2 refuses the raw form; prose that documents a rule would satisfy it |
| Cross-language reason literal | a second copy of `unsmoothed_options_book` | `MTM_REASON_OPTIONS` imported from `services.stitch_composite` | `src/__tests__/options-cash-wallet-withhold.census.test.ts` parses `stitch_composite.py` for `MTM_REASON_*` assignments and expects exactly one to trigger the predicate |
| Per-venue symbol list cap/dedup | a new bounded list | `_record_dq_flag` in `services/exchange.py` (cap `_DQ_LIST_MERGE_CAP = 64`) | already bounds the JSONB row; under option A it stays the in-process carrier |
| Proving a gate bites | a hand-run | `node scripts/mutation-runner/run.mjs --file <gate>` with `RED-UNDER-M` twins | the runner requires the FIRST `TEST FAILED (...)` to name the arm |

**Key insight:** every one of these six has an existing owner module and an existing test idiom. The risk is not missing machinery; it is the number of censuses each small change touches.

## Entry 1: `[225-MT5-SERVER-MISMATCH-TRANSIENT-COPY]` (PENDING ruling: research A, B, C)

**Facts** `[VERIFIED: opened]`:
- `routers/exchange.py:992-1019`: the arm answers `VenueTransientHTTPException(status_code=424, code="NETWORK_UNAVAILABLE", detail=NETWORK_ERROR_DETAIL, recoverable=True)` for both the login and the server mismatch; the server branch sets `probe_disqualified = "probe_server_mismatch"` and `trace.outcome = "transient_server_mismatch"`.
- `services/mt5_probe.py` `mt5_session_server_verdict` returns `True`/`False` for a non-blank `str` and **`None` when the reported server is absent, non-string or blank**; `assert_expected_server` raises `Mt5ServerMismatchError(login)` for anything but `True`. So the refusal covers "different" and "none reported".
- `Mt5ServerMismatchError` carries a FIXED message and only the login: "MT5 account mismatch: the terminal presented the expected login on another broker server". No server value, requested or reported, may be logged or formatted.

**A (recommended): a new distinct, still-retryable code.**
- Wire code: a new `MT5_SERVER_MISMATCH` (name is the planner's; avoid `MT5_WRONG_SERVER`, which exists at 400, non-recoverable). Status 424, `recoverable=True`, so `buildEnvelope` must derive `recoverable: true` from an action in `RECOVERABLE_ACTIONS` (`clear_and_retry` is the precedent). The card copy states the broker reported a different server name **or none**, asks the user to check the server name character for character, and says a retry with the same name can reach the same place (the honest reading of the unmeasured aliasing case). It must not claim the name is wrong and must not echo any server string (the `KEY_MT5_SERVER_UNKNOWN` copy is static for the same reason).
- Do NOT add it to `OUR_DEFECT_KEY_ERROR_CODES` without deciding it: the precedent notes the emitter already captures to Sentry for `SERVER_UNKNOWN` and a typo is the caller's doing; a session-on-another-server may be our terminal's state, so this is a judgement call to put in the plan.
- Worker half: add the `classify_exception` arm only if the founder wants `transient` instead of `unknown`; both retry. The message already names the server mismatch. A pin that the persisted text contains "broker server" and no server value is enough.
- RED-on-pre-fix gate: the changed `test_mt5_session_on_another_server_fails_closed_transient` asserts the new code and detail; pre-fix it answers `NETWORK_UNAVAILABLE`. The new fixture case through the real stack is RED pre-fix for the same reason. Neuter by reverting the `code=`/`detail=` in the server branch (byte-copy, `cmp`).

**B (alternative): permanent `MT5_WRONG_SERVER`.**
- Router: the server branch answers `VenueTransientHTTPException(400, "MT5_WRONG_SERVER", detail=MT5_WRONG_SERVER_DETAIL, recoverable=False)` (the same shape as the existing arm at about 1041). That detail says "Broker server not found - check the exact server name ...", which is false for the aliasing case the TODOS entry names.
- Adapter: `except Mt5AccountMismatchError` in `services/ingestion/mt5.py` would have to RETURN `_wrong_server()` (a `ValidationResult` with `permanent=True`) for the subclass instead of re-raising. Then the process_key permanence plumbing applies: `tests/test_process_key_permanence_plumbing.py` row `true-mt5-wrong-server` documents that a stated `permanent=True` answers 403 `recoverable` false at the synchronous gate and `long_fetch` honours it, **which would park a key on a case nobody has measured**.
- Pins to flip: `test_mt5_validate.py:1128`, `test_mt5_validate_parity.py:915` (both halves), `test_ingestion_mt5.py:451` (raise becomes a result), `test_mt5_validation_park.py:586` (trace outcome and park semantics), the fixture case; no new TypeScript code (`KEY_MT5_WRONG_SERVER` exists). The poll and derive arms stay transient.
- Risk: a permanent answer on a correct input is the harm the original review's hold condition (every measured verdict True) guards against; the measurement covers 11 live keys on 4 servers and "says nothing about brokers no key has connected through yet" (TODOS entry text).

**C (alternative): keep the transient answer, close by ruling.**
- No code. The shipping PR deletes the TODOS entry, names the ruling in the CHANGELOG, and should add ONE pin so the "closed by ruling" fact is itself falsifiable (for example, that the router's server branch still answers `NETWORK_UNAVAILABLE` with `recoverable=True`). Without a pin the next phase can change it silently.

## Entry 2: `[225-VENUE-SERVER-NORMALISED-CHECK]`

**Latest constraints on `public.api_keys.venue_server`** `[VERIFIED: supabase/migrations/20261123180000_api_keys_venue_server.sql]`:
```
ALTER TABLE public.api_keys
  ADD CONSTRAINT api_keys_venue_server_valid
  CHECK (venue_server IS NULL OR (btrim(venue_server, E' \t\r\n') <> '' AND char_length(venue_server) <= 128));
```
Only this CHECK exists. The unique index is `api_keys_user_exchange_venue_account_uniq` with member `(COALESCE(venue_server, ''))` (`20261126140500_api_keys_venue_server_index.sql`). The first migration's header says: "lower() on non-ASCII text depends on the database collation, so the column carries a blank and length CHECK and NO normal-form CHECK." This phase reverses that on purpose; say so in the new migration header.

**Writers (all normalise today)** `[VERIFIED: opened]`:
- SQL: `create_wizard_strategy` and `insert_api_key` stamp `NULLIF(lower(btrim(p_venue_server, E' \t\r\n')), '')`; `swap_account_slot` declares `v_server text := NULLIF(lower(btrim(p_venue_server, E' \t\r\n')), '')` and writes `venue_server = COALESCE(v_server, v_old_server)`; `commit_scenario_batch` reads it only.
- Python: `_backfill_mt5_server` (`services/account_identity.py:782`, `.update({"venue_server": server})` with `server = normalise_venue_server(...)`) and `_stamp` (`stamp["venue_server"] = server`).
- TypeScript: the routes pass `p_venue_server` to the RPCs only (`create-with-key/route.ts`, `validate-and-encrypt/route.ts`); no route writes the column directly.
- Tests that INSERT `venue_server` directly all use lower-case literals (`'srv-a'`, `'syn-srv-nf'`, `'synthetic-broker-live'`); I found no mixed-case direct insert in `supabase/tests`. The `test_commit_scenario_batch_venue_server_identity.sql` header prose says "srv-a and SRV-A are two accounts", a claim about the shared fixture, not a row it inserts. Wave 0 should still run the whole `supabase/tests` corpus (CI `sql-tests`) against the new migration, because grep cannot see a helper that builds the value.

**Migration shape.** Filename `YYYYMMDDHHMMSS_*.sql` with a 14-digit timestamp strictly above the remote tip (`migration-policy.yml` refuses a backdated addition; the tree tip is `20261202160000_ops_staleness_delivery_and_episodes.sql`, same at `origin/main`). Down file `supabase/migrations/down/<ts>-rollback.sql` (convention: `20261123180000-rollback.sql`: manual, off the auto-apply path, marker query first, ledger row left in place). House style: `SET LOCAL lock_timeout = '3s';`, no explicit transaction statements, catalogue-only verify `DO` block (no row read).

**The naming trap (measured).** Scratch PG16 cluster (`initdb -E UTF8 --locale=en_US.UTF-8`, torn down after):
```
create table t(s text);
alter table t add constraint api_keys_venue_server_valid check (s is null or (btrim(s, E' \t\r\n') <> '' and char_length(s) <= 128));
alter table t add constraint api_keys_venue_server_normalised check (s is null or s = lower(btrim(s, E' \t\r\n') collate "C"));
  blank refused by api_keys_venue_server_normalised
  129 refused by api_keys_venue_server_valid
  Abc refused by api_keys_venue_server_normalised
-- after dropping it and re-adding it as api_keys_venue_server_valid_normal_form:
  blank refused by api_keys_venue_server_valid (renamed)
```
`[VERIFIED: scratch PG16 run this session]`. PROD runs PG17 and the local lane `17.6.1.113`; that the same name-order evaluation holds there is `[ASSUMED]` (it is long-standing Postgres behaviour, not re-measured on 17). Consequence: a name that sorts BEFORE `api_keys_venue_server_valid` makes `6v-check-blank` (which sets `'   '`) and `6v-check-ws` (which sets `E'\t\r\n'`) fail on `v_cname IS DISTINCT FROM 'api_keys_venue_server_valid'`. Two safe shapes, pick one in the plan:
1. **Name after `_valid`**, for example `api_keys_venue_server_valid_normal_form` (sorts after, measured above). Keeps the CONTEXT expression verbatim. Fragile only to a future rename.
2. **Make the new CHECK disjoint from blank**: `venue_server IS NULL OR btrim(venue_server, E' \t\r\n') = '' OR venue_server = lower(btrim(venue_server, E' \t\r\n' ...))`. Order-independent, but deviates from the CONTEXT literal; needs a founder-visible note.
Either way, **Wave 0 must run the two existing arms against the new migration and require them GREEN**, and the new arm must assert its own constraint NAME (the file's idiom: `GET STACKED DIAGNOSTICS v_cname = CONSTRAINT_NAME`).

**Existing twins read at 876-1000 of `test_api_keys_venue_identity_uniq.sql`, and what the new CHECK does to each** (`[VERIFIED: opened]`; the file is the only gate whose setup list will load the migration):
- `6v-writes` twin replaces the stamp expression with a bare `NULL`: no insert of a value, no new refusal.
- `6v-writes-ws` twin strips the trim set; the call runs inside `BEGIN ... EXCEPTION WHEN OTHERS` that only records `SQLSTATE || ' ' || SQLERRM`, and the arm raises afterwards, so the first failure is still `TEST FAILED (6v-writes-ws)` whichever constraint refuses.
- `6v-check-blank` (twin: `DROP CONSTRAINT api_keys_venue_server_valid`) and `6v-check-ws` (twin: byte-edit of the blank leg) assert the refusing constraint NAME. Under their twins the new CHECK (when present in the lane) refuses the blank value, so each raises `... refused by constraint % and not by api_keys_venue_server_valid`, which still names the arm and is the intended RED. In the GREEN case the NAME ORDER decides (the section above).
- Reading is not proof: Wave 0 runs the WHOLE file through `node scripts/mutation-runner/run.mjs --file supabase/tests/test_api_keys_venue_identity_uniq.sql` (every twin RED with its own arm named, then GREEN) and the whole `supabase/tests` corpus through CI `sql-tests`, not only the two blank arms.

**`COLLATE "C"`: advisable, with a stated tradeoff** (all `[VERIFIED: scratch PG16, en_US.UTF-8]`):
- Default collation: `lower('ÉA')` = `éa`, `lower('İ')` = `i`, `lower('Σ')` = `σ`. With `COLLATE "C"`: `lower('ÉA' collate "C")` = `Éa`, `lower('İ' collate "C")` = `İ` (ASCII-only).
- `venue_server = lower(btrim(venue_server, E' \t\r\n') COLLATE "C")` is accepted: the explicit collation wins over the column's implicit one, no conflict error.
- Why C is the safe choice: any value the three writers produce has no ASCII upper-case character, so `lower(x COLLATE "C") = x` always holds and the CHECK can never falsely refuse a normaliser's output, on any database collation (TEST and PROD both report `en_US.UTF-8`, but the migration should not depend on that). Under the default collation a normaliser output that the DB lower-cases differently (the `İ` family) is theoretically refusable.
- The cost: upper-case non-ASCII input (for example `'É'`) is ADMITTED (`insert 'É'` passed in the probe). Broker servers are ASCII (PROD: 0 non-ASCII of 11), and the CONTEXT explicitly accepts this. State it in the migration comment so nobody reads the CHECK as "refuses all non-normal input".
- The CONTEXT also records PROD collation `en_US.UTF-8`; no database-level collation is changed.

**Gate arm.** Home: `supabase/tests/test_api_keys_venue_identity_uniq.sql`, beside `6v-check-blank` and `6v-check-ws` (same `UPDATE api_keys SET venue_server = ... WHERE id = v_key225` shape, same `check_violation` handler recording `CONSTRAINT_NAME`, R1-clean: handlers record only). Mutation twin, `sql` kind like `6v-check-blank`: `{"arm":"6v-check-normal-form","apply":[{"kind":"sql","stmt":"ALTER TABLE public.api_keys DROP CONSTRAINT <new name>"}]}`. Add the new migration filename LAST to that file's `RED-UNDER-SETUP` apply list (line 68; today it ends `...20261125132334_api_keys_venue_server_owner_read.sql","supabase/migrations/20261126140500_api_keys_venue_server_index.sql"`). Probes to assert: `'SRV-A'` refused, `' srv-a'` (leading space) refused, `'srv-a'` admitted, NULL admitted. Positive control arm is needed so the CHECK cannot pass vacuously.

**Censuses an added arm in an EXISTING file moves** (`[VERIFIED: opened]`, numbers must be re-measured at the head SHA):
- `scripts/mutation-floors.mjs` `ARMS_FLOOR` (line 3619, value `1167` at HEAD) raised by the number of new twinned arms, with a dated comment block like its neighbours; `FILES_FLOOR` (1411, `103`) and `WAIVED_CEILING` (3737, `0`) do NOT move (no new file, no waiver; never add a waiver, CLAUDE.md).
- `src/__tests__/mutation-runner-floors.test.ts`: `expect(totalAnchored).toBe(...)` (line 788) plus the synthetic FULL-log literals (19 occurrences of the old total, including per-file lines such as `file test_api_keys_venue_identity_uniq.sql: sections 18 / judged 20 / annotated 20 / waived 0 / biting 20` at 2351 and `file test_swap_account_slot.sql: sections 24 / ... ` at 2358).
- `src/__tests__/gate-family-meta.test.ts` line 945 carries the label `"scripts/mutation-floors.mjs :: ARMS_FLOOR=1167"`.
- `src/__tests__/mutation-annotation-parser.test.ts`: `armsSeen`, `stepsSeen`, `needles.length` (a `sql`-kind step adds an arm but not an `edit` step; an `edit`-kind twin adds both).
- `src/__tests__/lint-sql-gates.test.ts` line 528 pins `test_api_keys_venue_identity_uniq.sql::R2-functiondef-comment-strip::6`: a pre-existing R2 finding count for that file. A new arm that does not call `pg_get_functiondef` leaves it alone; one that does must use the comment-strip idiom.
- Derive every new number from `node scripts/mutation-runner/run.mjs --parse-only` (`arms: 0/N/0`, `coverage: files F/T`) and one full run, per the CLAUDE.md rule "Read the live thresholds ... never from a number restated here".

**RED-on-pre-fix:** the new arm is RED on the pre-migration lane (no constraint) and under the `DROP CONSTRAINT` twin; GREEN with it.

**Risks.** TEST holds PROD's catalogue and CI-written rows; a pre-existing non-normalised row on TEST would make the TEST apply refuse and block the PROD apply (CLAUDE.md: revert the merge, never edit `supabase-migrate.yml`). PROD is measured clean (0 of 11). Mitigation: a catalogue-only verify, and the plan names "revert the merge" as the remedy. PROD migrations auto-apply once `apply-test` succeeds with no human reviewer stop, so migration-reviewer and rls-policy-auditor must be clean BEFORE merge (founder memory rule).

## Entry 3: `[225-SWAP-LOCKSET-PIN]`

Covered by Pattern 2. Concretely:
- File: `supabase/tests/test_swap_account_slot.sql` (506 lines; header says `49` naive `RED-UNDER` lines = 24 prose + 24 twins + the SETUP line `[VERIFIED: grep -c]`). The new arm adds one prose + one twin, so the ratchets move by +1 arm.
- Function signature for the probe: `public.swap_account_slot(uuid, uuid, text, text)`.
- Arm name: pick one in the file's `SWAP-...` family, for example `SWAP-lockset`. Place it where the lock query is discussed or at the end before the cleanup; it needs no seeded rows (a pure catalogue read), so it cannot disturb the other arms' state.
- Assertion sketch: strip comments, then `IF v_def !~ 'WHERE\s+id\s+IN\s*\(\s*p_new_key\s*,\s*p_old_holder\s*\)\s+OR\s+account_shared_with_api_key_id\s*=\s*p_old_holder\s+ORDER\s+BY\s+id\s+FOR\s+UPDATE' THEN RAISE EXCEPTION 'TEST FAILED (SWAP-lockset): ...'`. The regex must be tested against BOTH the real body (GREEN) and the body with the clause removed (RED); run it on a scratch cluster or through the mutation runner.
- The twin: `{"arm":"SWAP-lockset","apply":[{"kind":"edit","file":"supabase/migrations/20261123180100_swap_account_slot.sql","find":"OR account_shared_with_api_key_id = p_old_holder","replace":"OR false","occurrences":1}]}` (`OR false` keeps the SQL valid; deleting the whole line also works but then `find` must include the newline). The declared setup list of the file already loads that migration.
- Out of scope and still true afterwards: the two-session interleaving (a real 40P01) is not driven; say so in the header rewrite.

## Entry 4: `[251-FLAG-WRITE-FAILURE-LOG]`

**The arm** `[VERIFIED: analytics-service/services/job_worker.py:3571-3587]`:
```
            def _stamp_phase2_flags() -> None:
                ctx.supabase.table("strategy_analytics").upsert(
                    { "strategy_id": strategy_id, "data_quality_flags": existing_flags, },
                    on_conflict="strategy_id",
                ).execute()
            try:
                await db_execute(_stamp_phase2_flags)
            except Exception as flag_exc:  # noqa: BLE001
                logger.warning(
                    "sync_trades: failed to stamp data_quality_flags "
                    "phase2_* for strategy %s: %s",
                    strategy_id, flag_exc,
                )
```
**In scope at that point** (all assigned earlier in `run_sync_trades_job`, which begins at line 2265): `strategy_id`, `existing_flags` (the merged dict about to be written), `phase1_failed`, `phase1_read_refused` (init 2376), `phase1_read_ran` (init 2379), `phase2_failed`, `phase2_success`, `exchange_dq_flags`, `binance_flags_cleared`, `owned_before` (defined always, `{}` when the daily read did not run). **`owned_after` is defined only INSIDE `if phase1_read_ran:`** (it is assigned in that block), so a naive reference in the `except` arm raises `NameError`/`UnboundLocalError` on a run where the daily read did not run. Hoist it (`owned_after = {...}` computed unconditionally, or an empty default) or compute the key names inside the arm from `existing_flags` and `owned_before`. Owned-key predicate: `_is_sync_owned_daily_pnl_key` (line 2241).
**What to log** (CONTEXT: key names only, no venue text): level ERROR; the literal word `data_quality_flags`; `phase1_read_refused=%s phase1_failed=%s`; the sorted owned key NAMES written (in `existing_flags`, owned) and cleared (in `owned_before`, absent now). Do not interpolate `flag_exc` text (a PostgREST error can carry column or row text); log `type(flag_exc).__name__`. If `logger.exception` is chosen, the traceback carries the message, so prefer `logger.error(..., exc_info=False)` plus the class name. The outcome stays unchanged (no re-raise, `DispatchResult` unchanged).
**Existing harness** `[VERIFIED: analytics-service/tests/test_sync_trades_store_truth.py]`: `_make_supabase(...)` builds `_FakeAnalytics` whose `upsert(...).execute()` records into `rec.analytics_upserts`; `_run_job(...)` drives the REAL `run_sync_trades_job` with patched preflight, `fetch_all_trades`, `db_execute` and `_RAW_TRADE_INGESTION_ENABLED`; `daily_flags` plants the drained flags; `REFUSED_CASES` lists refusal keys; `caplog` plus `LOGGER_NAME` and `_error_messages(caplog)` (line 964) already exist. **There is no parameter that makes the upsert raise**: add `flag_write_error: Exception | None = None` to `_make_supabase`, raised inside `_FakeAnalytics.upsert`'s `_execute` (mirror how `flag_read_error` and `sync_trades_error` are threaded).
**Test:** a refused run (`daily_flags={"daily_pnl_fetch_error": True, "daily_pnl_fetch_error_class": "NetworkError"}`, `ingestion=False`, `stored_flags={"daily_pnl_truncated_okx": True}` so one key is written and one cleared) with `flag_write_error=RuntimeError("secret-venue-text")`; assert: result `DONE`/unchanged, an ERROR record whose message contains `data_quality_flags`, `phase1_read_refused=True`, `daily_pnl_fetch_error` (written) and `daily_pnl_truncated_okx` (cleared), and does NOT contain `secret-venue-text`. RED pre-fix: the record is WARNING and names none of them. Neuter by reverting the `except` arm byte-for-byte.
**CI:** pytest from `analytics-service/`; mypy strict over `services/`.

## Entry 5: `[253-BINANCE-SYMBOLS-ON-PUBLIC-FLAGS]` (PENDING ruling: research A, B, C)

**Exposure, confirmed from the catalogue** `[VERIFIED: supabase/schema/baseline.sql]`: line 21051 `GRANT SELECT("data_quality_flags") ON TABLE "public"."strategy_analytics" TO "anon";` and the policy `"analytics_read" ... USING (EXISTS (... s.status = 'published' OR s.user_id = auth.uid()))`. So anon reads the column of every published strategy.

**Every writer and reader of the keys** `[VERIFIED: grep this session, services/ and routers/]`:
- Writers into the drain: `services/exchange.py` `_record_dq_flag("binance_partial_symbols" | "binance_unlisted_symbols" | "binance_page_cap_symbols" | "binance_untimed_page_symbols" | "binance_deadline_symbols", ...)` (3234-3255), `_check_fee_currency_mismatch` (`fee_currency_mismatch_samples`, samples `f"{exchange}:{symbol}:{fee_currency}"`, cap 16), `_make_fill_dict` (`unknown_trade_side_samples`, scrubbed, 96 chars, cap 16). The merge in `_record_dq_flag` dedups and caps lists at `_DQ_LIST_MERGE_CAP = 64`.
- The ONE place they reach the public row: `run_sync_trades_job` merges `exchange_dq_flags` into `existing_flags` (`existing_flags.update(exchange_dq_flags)` at the "Audit-2026-05-07 C-0225" block, about 3440) and upserts. `routers/cron.py:1095` and `services/job_worker.py:10804` and `okx_archive_job.py:1691` drain the buffer but only read verdicts; they write no list to the row.
- Carry: `services/binance_sync_flags.py` `BINANCE_SYNC_FLAG_KEYS` (three `_TRUE_KEYS`, five `_SYMBOL_LIST_KEYS`, one `_NON_NEGATIVE_INT_KEYS`), `_valid` (symbol lists must be "a non-empty list of str"), `carry_binance_sync_flags`, `clear_absent_binance_sync_flags(existing, fresh)` (removes an allowlisted key `fresh` does not carry), `read_binance_sync_flags`. Consumers: `analytics_runner.py` (carry at 2445; failure writers at 2018, 2671, 2744 via `read_binance_sync_flags`), `job_worker.py` (3492 the clear, 7684 and 13800 the derive prestamp), TypedDict fields at `analytics_runner.py:319-323` (`binance_*_symbols: list[str]`).
- In-process readers (do NOT read the persisted row): the cursor gate `_fills_incomplete`, `_fills_stopped`, `_earliest_through` read **truthiness of the drained `exchange_dq_flags`** (`job_worker.py` about 2937-3020): `_fills_stopped = "binance_read_through_ms" in exchange_dq_flags or any(exchange_dq_flags.get(key) for key in ("binance_page_cap_symbols", "binance_untimed_page_symbols", "binance_deadline_symbols"))` and `exchange_dq_flags.get("binance_partial_symbols")` at 3020. They never need names. This is the fact that makes option A cheap.
- **The "Phase 250 quiet-prefix exception" the TODOS entry names is not a persisted-row reader.** A quoted, case-insensitive grep over `analytics-service/` (`*.py`) for `quiet.prefix` finds only the founder-ruling comment at `job_worker.py:382` ("quiet-prefix deadline known limit ... leaves the cursor where it was, named by `binance_deadline_symbols` on every such run") and test docstrings (`tests/test_binancefills_walk.py:648`, `tests/test_binancefills_e2e.py:40` and `693`). The behaviour it describes is the `_fills_stopped` deadline branch above, which reads the DRAINED flag. A second grep for any read of a stored `binance_*` key (`existing_flags.get("binance`, `["binance`) in `services/` and `routers/` found none; the only `.get("binance_...")` hits are on `exchange_dq_flags` (2943, 3020). So converting the PERSISTED shape never starves the quiet-prefix logic. The one assumption left is that nothing outside `analytics-service/services` and `routers` reads the stored list (no hit in `src/`, `supabase/tests`, `scripts/`); that is `[ASSUMED]` for any consumer outside this repo.
- Frontend, SQL and admin readers: **none** (`grep` of `src/`, `supabase/tests`, `scripts/` for all seven key names returned no hit beyond `TODOS.md`).

**A (recommended): counts on the public row, names in the operator log, no migration.**
- Design: keep the lists IN PROCESS (the `_record_dq_flag` carrier and the cursor gate are untouched). At the single stamp site, map the list keys to count keys before `existing_flags.update(...)`, and log the names there (WARNING/ERROR, strategy id + key + names, operator log only). Suggested public keys: `binance_partial_symbol_count`, `binance_unlisted_symbol_count`, `binance_page_cap_symbol_count`, `binance_untimed_page_symbol_count`, `binance_deadline_symbol_count` (positive int; absent when empty), and for the two sample keys a count each (`fee_currency_mismatch_sample_count`, `unknown_trade_side_sample_count`). Note the count is of the CAPPED list (at most 64, 16 for samples): say "at least" in any copy, or count before the cap.
- What must change together (the whole persisted-shape chain): `_SYMBOL_LIST_KEYS`/`_valid` (shape becomes positive int, bool excluded like the existing int key) and `BINANCE_SYNC_FLAG_KEYS`; `clear_absent_binance_sync_flags` is keyed on the persisted names, so its `fresh` argument must be the MAPPED dict, not the raw drain; the TypedDict fields; the map applied once at the merge. The two `*_samples` keys are not in the allowlist today (they die at the next derive prestamp); decide whether to keep that or carry the counts.
- **Tests that read the persisted/carried list shape and move** (`[VERIFIED: grep]`; re-run pytest to get the true set, do not trust this list as complete): `tests/test_binance_sync_flags.py` (shape and allowlist, the F5 neuter), `tests/test_binancefills_cursor.py` (`_ALL_NINE`, `TestBinanceSyncFlagClearing` asserting `shared["binance_deadline_symbols"] == ["BTCUSDT"]`, lines about 1139-1263 and the carry cases), `tests/test_binancefills_e2e.py` (asserts on `rec1.analytics_upserts[-1]["data_quality_flags"]`: `flags1.get("binance_partial_symbols") == ["ETHUSDT"]` and the page-cap, unlisted, deadline cases), `tests/test_csv_analytics_runner.py` (carry and malformed-shape cases about 2010-2050), `tests/test_derive_broker_dailies_dualmode.py` (`_SYNC_KEYS` carried across the prestamp), `tests/test_sync_trades_store_truth.py` (line 917 area), `tests/test_stamp_io_exhaustive.py` (imports the allowlist). Tests at the DRAIN level stay as they are (`tests/test_exchange.py`, `tests/test_binancefills_walk.py`, `tests/test_closed_sets.py` for `unknown_trade_side_samples`), because the in-process carrier is unchanged. The drained INPUT literals in `test_binancefills_cursor.py` (`fills_flags={"binance_partial_symbols": [...]}`) also stay; only what is asserted on the persisted row changes.
- **Gate for the CONTEXT claim "an anon read returns no symbol string":** the persisted shape is decided by a Python writer, which a SQL gate cannot run, and the repo's `*_live.py` and skip-if tests never run in CI. The feasible equivalent has two halves: (1) a pytest through the REAL `run_sync_trades_job` with the existing `_make_supabase`/`_run_job` harness, planting every list key with distinctive symbol strings, and asserting a recursive walk of the upserted `data_quality_flags` finds none of them as a key, a value or a substring (RED pre-fix because the lists are in the payload), plus the same assertion after the derive prestamp and CSV rebuild carry; (2) the existing grant-layer fact (anon column grant + `analytics_read`) stays as the reason the writer is the control. State plainly in the plan that the literal PostgREST-as-anon read is not exercised in CI. For (2) the style precedent is `supabase/tests/test_strategy_analytics_anon_grants.sql`.
- A SQL arm is still possible for the GRANT fact only (assert anon can read the column, so the writer remains the control); it adds no protection and moves the censuses, so it is optional and not recommended.
- RED-on-pre-fix: gate (1).

**B (alternative): owner-only table for the names.**
- Precedent: `allocator_equity_derived` (migration `20260717233529_allocator_equity_derived_surface.sql`: `CREATE TABLE`, `owner_select` policy, `service_all` policy, `key_inputs:<api_key_id>` per-key rows). Surface for B: a new table (for example keyed by `strategy_id`) with owner-select plus service-all RLS, a migration + down file + SQL gate (RLS arms + the censuses above, possibly a new file so `FILES_FLOOR` moves), migration-reviewer and rls-policy-auditor, a baseline re-dump, a SECOND write at the stamp site with its own failure mode (a new instance of Entry 4's problem), a clear rule, carry through derive and CSV rebuild, and a reader for operators. The public row STILL needs a count or boolean for any reader that wants "something was stopped"; the cursor gate does not (it reads the drain). Strictly more work than A for no consumer of the names.

**C (alternative): revoke anon SELECT on `data_quality_flags`.**
- Mechanism exists: the 20261127220000 default-deny with `HIDDEN_COLUMN_EXEMPTIONS` in `test_strategy_analytics_anon_grants.sql` (empty today).
- Blast radius, measured: `src/lib/queries.ts:279` projects `cumulative_method:data_quality_flags->>cumulative_method` and many siblings in the list selects, and about 30 non-test files under `src/` read `data_quality_flags`. A column privilege covers every expression over the column (`GRANT 4` note: a `->` path read is refused 42501), so revoking it for anon breaks every anon-rendered list, factsheet and OG surface that projects a flag. Whether each runs as anon or through a service client is `[ASSUMED]` per file; the census test `options-cash-wallet-withhold.census.test.ts` lists the readers. Not recommended without a full reader audit.

## Entry 6: `[252-SINGLEKEY-OPTIONS-CASH]`

**Terminology (resolves the TODOS title).** In `run_derive_broker_dailies_job` (line 6607) `is_key_mode = bool(job.get("api_key_id"))` (line 6642) means the ALLOCATOR per-key derive. It owns no `strategy_analytics` row and already builds an options basis headline (`_KEY_MODE_OPTIONS_BASES`, lines about 8461-8620). The TODOS phrase "single-key key-mode Deribit options strategy" means a **strategy backed by one API key** (strategy mode), which is the `not is_key_mode` branch. The fix lives in strategy mode only; key mode is untouched ("F5 (D-12): strategy mode is untouched; its MTM and smoothed passes keep their `not is_key_mode` gates").

**The seam.** The MTM second pass runs only under (`job_worker.py` 8693-8696):
```
                if (
                    not is_key_mode
                    and pnl_basis == DEFAULT_PNL_BASIS
                    and _completeness.has_option_activity
                ):
                    mtm_attempted = True
```
That predicate is exactly "strategy mode, cash headline, option activity", so **`mtm_attempted` is the existing proxy for the stamp condition**. The prestamp writes the reason only on degrade (13389-13390):
```
    if mtm_attempted and mtm_gated_reason is not None:
        _prestamp_flags["mtm_gated_reason"] = mtm_gated_reason
```
Minimal change: at that site stamp `MTM_REASON_OPTIONS` whenever `mtm_attempted` (strictly `_completeness.has_option_activity is True`, matching the file's own `is True` discipline: a truthy non-bool must not raise it; note the pass gate itself is truthiness, so assert `is True` at the stamp or via a local), importing it beside the existing `from services.stitch_composite import (MTM_REASON_ANCHOR_RACE, ...)` at 8113 or at the 13142 import. `mtm_gated_reason` has no other reader after 13389 (init at 7269, sets at 8717, 8756, 8804, 13237).

**Precedence.** The single `mtm_gated_reason` slot cannot hold two reasons, and `isOptionsCashWalletReason` is `value === OPTIONS_CASH_WALLET_REASON` (`src/lib/factsheet/headline-basis.ts:144`, constant `"unsmoothed_options_book"` at 136). So if the existing degrade reason wins, a single-key options book whose MTM pass degraded keeps PUBLISHING the cash wallet (the reason is not the trigger). The fix therefore overrides the degrade reasons with the options reason; the degrade cause stays in the existing WARNING logs (every degrade site already logs). This is a real behaviour decision for the plan to state, not an implementation detail. `mtmDisabledReasonCopy` then shows the options copy for a disabled MTM toggle, which is also the more honest copy.

**Conflict with the persisted `metrics_json_by_basis.mark_to_market`?** For composites the reason accompanies an ABSENT `mark_to_market` (`stitch_composite.py:84-106` comment: "Its MTM meaning survives in the ABSENT `mark_to_market` by-basis key, which is what disables the MTM toggle"). On a single-key row where the MTM pass SUCCEEDED the object is persisted AND the reason is now present. The readers tolerate it: `singleKeyBasisOpts` (`src/lib/factsheet/composite-read-path.ts:844`) builds `mtmGate = { available, reason }` independently, so the toggle can be available while a reason string is carried, and `mtmDisabledReasonCopy` is read only when the gate is disabled. What the withhold does: `headlineVerdict` (`headline-basis.ts:269`) returns `withheld/options_cash_wallet` first, so `applyHeadlineBasis(cashHeadline, dqf)` redacts the cash headline (the single-key arm, `composite-read-path.ts` about 1108); the OG card route calls `isOptionsCashWalletBook`; lists and rankings skip it (`src/lib/queries.ts` 438, 1149, 1639). **Open product question for the planner:** the persisted un-smoothed MTM object and the smoothed object stay toggle-able on the single-key page (the composite arm withholds the smoothed object with the reason at `composite-read-path.ts:428`; the single-key arm does not). CONTEXT scopes this phase to the stamp only; record the residual in the plan and the CHANGELOG, do not widen.

**Stale comment to fix in the same change:** `composite-read-path.ts` (about 1113): "The producer is composite-only, so a single-key row cannot carry it today". It becomes false.

**CSV rebuild carry** `[VERIFIED: analytics-service/services/analytics_runner.py:2356-2359]`:
```
            _was_composite = bool(existing_flags.get("composite"))
            _mtm_reason = existing_flags.get("mtm_gated_reason")
            if _mtm_reason and not _was_composite:
                data_quality_flags["mtm_gated_reason"] = _mtm_reason
```
Any non-composite row carries the prestamped reason through the rebuild, so no `analytics_runner.py` change is needed; add one pin that the options reason survives the rebuild. A composite-to-single transition is safe: the derive prestamp replaces the column wholesale and drops `composite`.

**Existing tests that move (all `analytics-service/tests/test_mtm_single_key.py`, `[VERIFIED: grep -n mtm_gated_reason]`; fourteen assertion sites in about twelve tests):** every assertion of a specific degrade reason or of the success path carrying none: 467 (`SUMMARY_COVERAGE`), 551 (`ANCHOR_RACE`), 585, 620 (option-row-field), 719 (`"mtm_gated_reason" not in prestamp["data_quality_flags"]` on the success path, which is now the headline of the fix), 753, 917 (`test_sc4_cash_parity_mtm_on_vs_off`: "On the success path neither run stamps mtm_gated_reason"), 950 (`test_sc4_cash_parity_mtm_degraded`: `dq_a.pop("mtm_gated_reason", None) == MTM_REASON_SUMMARY_COVERAGE`), 1058, 1347, 1514, 1925, 2068 (`not in` for the smoothed timeout), 2114. Non-options books (`test_perp_only_book_runs_single_pass`, `test_non_options_deribit_authoritatively_nulls_by_basis` 780, `test_ccxt_venue_authoritatively_nulls_by_basis` 809, `test_benchmark_failure_never_gates_mtm` 839) stay: no option activity, no reason. The SC-4 cash-parity pin must keep meaning "cash numbers byte-identical"; restate it as parity of the cash series with the reason popped, not as "no flag".

**Smoothed headline configured:** `pnl_basis == PNL_BASIS_SMOOTHED_MTM` (the config can pin it, `job_worker.py` 8222-8250) leaves `mtm_attempted` False, so no reason is stamped and that row's headline is not the cash wallet. Keep that exclusion explicit in a pin (a row with `pnl_basis='smoothed_mtm'` carries no options reason).

**Frontend:** no code change required (every reader already keys on the reason). Add or extend a vitest only if the plan changes a reader. The cross-language pin `src/__tests__/options-cash-wallet-withhold.census.test.ts` reads `stitch_composite.py` and expects exactly one triggering `MTM_REASON_*`; do not add a new `MTM_REASON_*` assignment in `job_worker.py` or anywhere else (the census parses only `stitch_composite.py`, but a second options literal would defeat "one owner").

**RED-on-pre-fix:** a new pytest in `test_mtm_single_key.py`: an options book (`has_option_activity` True, cash headline, strategy mode) whose MTM pass SUCCEEDS has `prestamp["data_quality_flags"]["mtm_gated_reason"] == MTM_REASON_OPTIONS`; pre-fix the key is absent. Plus the key-mode and perp-only negative controls so the gate cannot pass vacuously. Neuter by reverting the prestamp line.
**Reversibility note (CONTEXT):** PROD has no such strategy; the remedy for any touched series is a re-derive, never a backfill UPDATE.

## Runtime State Inventory

Not a rename or migration phase. Stored state exists only for: `api_keys.venue_server` (measured 11 rows, 0 non-normalised, by the orchestrator) and `strategy_analytics.data_quality_flags` (measured 0 rows carrying the symbol-list keys; the option-A rename means a FUTURE sync writes count keys and no old list key exists to migrate). Nothing found in OS-registered state, secrets, or build artifacts; the CHANGELOG/TODOS edits are code edits.

## Common Pitfalls

### Pitfall 1: the new CHECK steals the failure name from the old one
**What goes wrong:** existing arms `6v-check-blank` and `6v-check-ws` go RED naming the wrong constraint. **Why:** CHECKs are evaluated in name order and the new name sorts first (measured). **Avoid:** a name that sorts after `api_keys_venue_server_valid`, or a blank-disjoint expression. **Warning sign:** `a whitespace-only venue_server was refused by constraint api_keys_venue_server_normalised and not by api_keys_venue_server_valid`. The other twins of that file were read and are not affected (see Entry 2), but only a whole-file runner run proves it.

### Pitfall 2: the lock-clause arm passes with the clause deleted
**What goes wrong:** an `ILIKE '%account_shared_with_api_key_id = p_old_holder%'` matches the re-point UPDATE (line 253) and the sibling WHERE (273). **Avoid:** anchor the regex on the one `FOR UPDATE` query. **Warning sign:** the mutation runner reports `survived` or names another arm.

### Pitfall 3: `owned_after` is not defined on every run
**What goes wrong:** the new log line raises inside the `except`, replacing the upsert failure with a `NameError`. **Avoid:** hoist or recompute. **Warning sign:** the handler test with `phase1_read_ran` False errors instead of logging.

### Pitfall 4: logging the exception text
**What goes wrong:** `flag_exc` can carry PostgREST detail. **Avoid:** class name only; the test plants a sentinel string and asserts it is absent.

### Pitfall 5: counting after the cap
**What goes wrong:** the public count tops out at 64 (16 for samples) and reads as a total. **Avoid:** count before the cap or word the key `..._at_least`; decide in the plan.

### Pitfall 6: options reason loses to a degrade reason
**What goes wrong:** a degraded single-key options book keeps publishing the cash wallet. **Avoid:** override at the prestamp, log the degrade cause, move the fourteen assertion sites.

### Pitfall 7: a minted wizard code without its table row or roster entries
**What goes wrong:** the dialogs render `UNKNOWN`, whose copy offers a Retry. **Avoid:** the four `wizardErrors.ts` touch points plus the roster and invariant tests (see Pattern 1).

### Pitfall 8: stale census literals
**What goes wrong:** `ARMS_FLOOR` and its mirrors disagree after a new arm. **Avoid:** measure with `--parse-only` and one full run at the head SHA; parallel phases (an up-to-five-phase cap) also edit these files, so re-base the numbers at ship time, not at plan time.

## Code Examples

### Static source arm (Pattern 2), idiom from `test_compute_job_seed_hold.sql:333`
```sql
-- Source: supabase/tests/test_compute_job_seed_hold.sql (arm 8), adapted
v_def := regexp_replace(
  pg_get_functiondef('public.swap_account_slot(uuid,uuid,text,text)'::regprocedure),
  '--[^\n]*', '', 'g');
IF v_def !~ 'IN\s*\(\s*p_new_key\s*,\s*p_old_holder\s*\)\s+OR\s+account_shared_with_api_key_id\s*=\s*p_old_holder\s+ORDER\s+BY\s+id\s+FOR\s+UPDATE' THEN
  RAISE EXCEPTION 'TEST FAILED (SWAP-lockset): the lock query no longer carries OR account_shared_with_api_key_id = p_old_holder';
END IF;
```
(`pg_get_functiondef` stores the plpgsql body verbatim, so the whitespace in the migration is what the regex sees; validate on the lane.)

### Named-constraint refusal (Entry 2), idiom from `6v-check-blank`
```sql
BEGIN
  UPDATE api_keys SET venue_server = 'SRV-A' WHERE id = v_key225;
  RAISE EXCEPTION 'TEST FAILED (6v-check-normal-form): an upper-case venue_server was ADMITTED';
EXCEPTION WHEN check_violation THEN
  GET STACKED DIAGNOSTICS v_cname = CONSTRAINT_NAME;
  IF v_cname IS DISTINCT FROM '<new constraint name>' THEN
    RAISE EXCEPTION 'TEST FAILED (6v-check-normal-form): refused by constraint % and not by the normal-form CHECK', v_cname;
  END IF;
END;
```

### Failed flag write (Entry 4)
```python
# in the except arm of run_sync_trades_job, key NAMES only, never flag_exc text
logger.error(
    "sync_trades: failed to write data_quality_flags for strategy %s "
    "(%s; phase1_read_refused=%s phase1_failed=%s owned_written=%s owned_cleared=%s)",
    strategy_id, type(flag_exc).__name__, phase1_read_refused, phase1_failed,
    sorted(written), sorted(cleared),
)
```

## State of the Art

| Old Approach | Current Approach | When Changed | Impact |
|--------------|------------------|--------------|--------|
| `COMPLETED => covered_digest` verification | `verified_at_sha` + `drift_subjects` | founder 2026-09-18 | SUMMARY and VERIFICATION frontmatter must use the new pair (CLAUDE.md) |
| Review-survivor entries in `TODOS.md` | LOW/Info stay in `REVIEW.md`; closed entries deleted in the shipping PR | founder 2026-11-14 | the ship PR deletes all closed TODOS entries and names them in the CHANGELOG |
| sql-tests on shared TEST | sql-tests on a private local-stack lane (`LANE_PG_VERSION` `17.6.1.113`) | Phase 164.4.2, 164.9.4 | a migration's new CHECK is replayed on the lane before merge; only VAC-08 (`test-db-drift`) reads shared TEST |

**Deprecated/outdated:** the `[skip ci]` family in any message; `covered_digest`/`covered_files`; hand-numbering `TODOS.md` ids.

## Assumptions Log

| # | Claim | Section | Risk if Wrong |
|---|-------|---------|---------------|
| A1 | PG17 (PROD) and the lane's `17.6.1.113` evaluate CHECK constraints in name order exactly as the PG16 scratch cluster did | Entry 2 | the naming guard is unnecessary (harmless) or insufficient (the existing arms still go RED, caught in Wave 0) |
| A2 | `COLLATE "C"` `lower()` ASCII-only behaviour holds on PG17 as measured on PG16 | Entry 2 | the CHECK would admit/refuse a different non-ASCII set; irrelevant for ASCII broker servers, caught by the new arm's own probes |
| A3 | The anon-rendered pages project `data_quality_flags` through an anon client (so revoking the column breaks them) | Entry 5 option C | option C would be cheaper than stated; only matters if the founder picks C |
| A4 | `mtm_gated_reason` has no reader in `job_worker.py` between its last set and the prestamp read | Entry 6 | an unseen reader could observe the override; a grep for `mtm_gated_reason` in `services/` is the check |
| A5 | `unknown` vs `transient` error_kind differ only in DB-side retry accounting, not in user-visible behaviour | Entry 1 | the optional `classify_exception` arm changes more than the message; read `mark_compute_job_failed` before adding it |
| A6 | Whether the new MT5 code belongs in `OUR_DEFECT_KEY_ERROR_CODES` | Entry 1 | wrong page/Sentry behaviour for a session fact that may be our terminal's state; a plan-level decision |

## Open Questions (RESOLVED)

1. **MT5 ruling (A, B or C).** What we know: all three are researched above. Unclear: the founder's pick. Recommendation: A. The plan should carry the pick as a locked decision and leave the other branches out.
   - RESOLVED 2026-12-06 by founder ruling (CONTEXT, verbatim): "New retryable message (Recommended)", option A. Plans 06 and 07 implement it; B and C are dropped. Sub-items decided in plan 06: the dashboard key forms get the detail sentence only (no named 424 arm), the code is not in `OUR_DEFECT_KEY_ERROR_CODES`, and the worker needs no code change (`unknown` retries like `transient`; plan 07 pins it).
2. **Symbol-list ruling (A, B or C).** Recommendation: A. Sub-question for the plan: count before or after the 64 cap, and whether the two `*_samples` counts are carried through the derive.
   - RESOLVED 2026-12-06 by founder ruling (CONTEXT, verbatim): "Counts only on public row (Recommended)", option A; plan 04. Sub-questions: the count is of the stored list after the cap (orchestrator decision); the two `*_samples` counts are not carried through the derive, as the lists were not.
3. **Single-key precedence.** The options reason overrides the existing degrade reasons (recommended). If the founder wants the degrade reason preserved, a second flag is needed, which widens scope.
   - RESOLVED 2026-12-06 by orchestrator decision (not a founder ruling): the options reason overrides the degrade reasons, and the replaced reason is named in a WARNING; plan 05.
4. **Does the single-key page keep the un-smoothed MTM and smoothed toggles once the cash headline is withheld?** Today they stay. CONTEXT scopes only the stamp; record the residual.
   - RESOLVED 2026-12-06: the toggles stay as they are (orchestrator decision). Plan 05 pins that and records the residual for the CHANGELOG.
5. **Constraint name or disjoint expression (Entry 2).** Recommendation: the post-`_valid` name, keeping the CONTEXT expression verbatim; confirm with Wave 0.
   - RESOLVED 2026-12-06 by orchestrator decision: the disjoint-from-blank expression (with `COLLATE "C"`), not the post-`_valid` name, so the evaluation order of the two CHECKs cannot decide any value; plan 01, which states why this admits the same set as the CONTEXT literal combined with `_valid`.

## Environment Availability

| Dependency | Required By | Available | Version | Fallback |
|------------|------------|-----------|---------|----------|
| Python + pytest | all analytics tests | yes | Python 3.14.3 local (CI 3.12), pytest 9.0.2 | none needed; run from `analytics-service/` only |
| mypy | analytics typecheck | yes | 2.0.0 | none; run the exact CI command |
| Node | vitest, runners | yes | v25.8.1 (CI Node 22; CI-only flake class noted in repo) | none |
| `node_modules` | vitest, `scripts/*.mjs` | **no** in this worktree | - | `npm ci` in the worktree (or a read-only symlink to the main checkout's `node_modules`; never write into the main checkout) |
| Postgres server binaries | scratch probes, `scripts/pg-lane/run.sh`, mutation runner | yes | `/opt/homebrew/opt/postgresql@16` (a `pg_ctl` 18.6 is also on PATH) | the lane honours `PGBIN`; no Docker |
| Docker / local-stack lane | `sql-tests` corpus | not used (instruction) | - | CI `sql-tests` runs the corpus; locally use the pg-lane for the files you touch |
| Database access | none | not touched | - | PROD figures come from CONTEXT |

**Missing dependencies with no fallback:** none. **With fallback:** `node_modules`.

## Validation Architecture

`[VERIFIED: .planning/config.json]` `"nyquist_validation": true` under `workflow`, so this section is required.

### Test Framework
| Property | Value |
|----------|-------|
| Framework | pytest 9.0.2 (analytics), vitest (frontend), SQL gate files + mutation runner (database) |
| Config file | `analytics-service/pyproject.toml` (mypy), `vitest.config.ts` (coverage ratchet; read thresholds there), `scripts/mutation-floors.mjs` |
| Quick run command | `cd analytics-service && python3 -m pytest <file> -x -q` |
| Full suite command | `cd analytics-service && python3 -m pytest -q`; `npx vitest run <files>`; `node scripts/mutation-runner/run.mjs --file supabase/tests/<gate>.sql` |

### Phase Requirements -> Test Map (RED-on-pre-fix gate per entry)
| Entry | Behaviour | Test Type | Automated Command | File Exists? |
|-------|-----------|-----------|-------------------|-------------|
| MT5 mismatch (A) | wizard validate answers the new recoverable code, not `NETWORK_UNAVAILABLE`; fixture case; TS parity | unit + real-stack | `python3 -m pytest tests/test_mt5_validate.py tests/test_validate_key_venue_transient.py tests/test_mt5_server_known.py tests/test_raw_5xx_census.py -x -q`; `npx vitest run tests/lib/validate-key-venue-transient-parity.test.ts src/lib/wizardKeyRosters.test.ts src/lib/seam-venue-vocabulary.invariant.test.ts src/lib/dialog-envelope.invariant.test.ts src/components/strategy/UpdateMt5SecretDialog.test.tsx` | files exist; new case/rows are Wave 0 |
| venue_server CHECK | non-normalised write refused by NAME; blank still refused by `_valid` | SQL gate + mutation | `bash scripts/pg-lane/run.sh --workdir <scratch> --apply <setup list incl. new migration> --gate supabase/tests/test_api_keys_venue_identity_uniq.sql`; `node scripts/mutation-runner/run.mjs --file supabase/tests/test_api_keys_venue_identity_uniq.sql` | file exists; arm + migration are Wave 0 |
| swap lock set | static arm bites when the clause is removed | SQL gate + mutation | `node scripts/mutation-runner/run.mjs --file supabase/tests/test_swap_account_slot.sql` | file exists; arm is Wave 0 |
| flag-write log | ERROR names `data_quality_flags`, refusal key, owned keys; no exception text | handler test | `python3 -m pytest tests/test_sync_trades_store_truth.py -x -q` | exists; needs the `flag_write_error` fake param (Wave 0) |
| symbol lists (A) | no symbol string anywhere in the upserted/carried flags; counts present | handler + carry tests | `python3 -m pytest tests/test_binance_sync_flags.py tests/test_binancefills_cursor.py tests/test_binancefills_e2e.py tests/test_csv_analytics_runner.py tests/test_derive_broker_dailies_dualmode.py tests/test_sync_trades_store_truth.py -x -q` | exist; new no-symbol-string test is Wave 0 |
| single-key options | success-path options book prestamp carries `unsmoothed_options_book`; key-mode/perp-only/smoothed-config controls do not | unit | `python3 -m pytest tests/test_mtm_single_key.py tests/test_csv_analytics_runner.py -x -q` | exists; new test + ~13 moved pins are Wave 0 |

Each gate is shown RED on a neutered copy with its arm named, restored from a byte backup (`cp`, `cmp`, never `git checkout/restore/stash` on uncommitted work), then GREEN, with the output pasted verbatim into the plan SUMMARY (CONTEXT process decision; CLAUDE.md "Data-integrity and user-facing gates must be able to fail").

### Sampling Rate
- **Per task commit:** the single touched test file(s) above.
- **Per wave merge:** `cd analytics-service && python3 -m pytest -q` plus `mypy --strict ...` (exact CI command), and `npx vitest run` over the touched TS files.
- **Phase gate:** CI green bound to the head SHA with the expected check count (CLAUDE.md: count the checks, do not read "no red").

### Wave 0 Gaps
- [ ] `flag_write_error` parameter on `_make_supabase` (`tests/test_sync_trades_store_truth.py`).
- [ ] The new migration and its down file; add it LAST to `test_api_keys_venue_identity_uniq.sql`'s `RED-UNDER-SETUP`; run the WHOLE file through the mutation runner (every twin RED naming its own arm, then GREEN), with `6v-check-blank` and `6v-check-ws` GREEN against the real migration.
- [ ] Fixture case + `EXPECTED_FIXTURE_TRIGGERS` entry + TS parity counts + the roster/invariant rows (MT5 A only), and the decision on the two dashboard key forms (sentence only, or a named 424 arm).
- [ ] Re-measure `--parse-only` and one full runner run after the SQL arms land, then move `ARMS_FLOOR` in `scripts/mutation-floors.mjs` and its literal mirrors in three test files: `src/__tests__/mutation-runner-floors.test.ts` (19 occurrences of the old total), `src/__tests__/gate-family-meta.test.ts` (1, the `ARMS_FLOOR=` label), `src/__tests__/mutation-annotation-parser.test.ts` (2). `[VERIFIED: grep -c 1167 per file]`. `ci.yml`, `sql-mutation-nightly.yml` and `scripts/mutation-runner/run.mjs` mention the symbol but carry no literal.
- [ ] `node_modules` in the worktree.
- [ ] Re-measure which pytest files fail after the symbol-count mapping; this document's list is a starting set.

### CI checks a ship PR must pass, per touched area
| Area | Job(s) in `.github/workflows/ci.yml` (and others) |
|------|----------|
| analytics Python | `python` (pytest with the 80% cov-fail-under floor, mypy strict step at line 4739); `test-db-drift` is not affected |
| frontend TS | `frontend-typecheck`, `frontend-lint`, `frontend-test` shards, `frontend-coverage` (vitest ratchet), `knip`, `frontend` aggregator; `frontend-policy` |
| SQL gates | `sql-gate-lint` (seven rules; `node scripts/lint-sql-gates.mjs --self-test`), `sql-mutation` (subset or FULL on a push; a `workflow_dispatch` is FULL), `sql-tests` (private local-stack lane replays the PR's new migration on the dump), `sql-mutation-nightly` is not a PR gate |
| migration PR | `migration-policy.yml` (14-digit name, not backdated), `migration-drift-check.yml` (VAC-04, only for a changed function body: none here), `supabase-migrate.yml` apply-test then PROD auto-apply on merge; migration-reviewer and rls-policy-auditor clean BEFORE merge; baseline re-dump PR afterwards is pre-authorized |
| repo hygiene | `version-gate` (VERSION and package.json byte-equal 4-digit strings, never `npm version`), CHANGELOG entry per CLAUDE.md (every commit mapped to a bullet; name each deleted TODOS id; no skip-trailer token anywhere), `check-planning-hygiene.ts`, `secret-scan` (never quote a credential-shaped literal in CHANGELOG prose), `plan-anchor-verify` re-resolves every `file:line` anchor a pending PLAN asserts: cite anchors by symbol and keep them true |

## Security Domain

`[VERIFIED: .planning/config.json]` carries no `security_enforcement` key (`grep -n security` found nothing), so it is enabled.

### Applicable ASVS Categories
| ASVS Category | Applies | Standard Control |
|---------------|---------|-----------------|
| V2 Authentication | no | - |
| V3 Session Management | no | - |
| V4 Access Control | yes (Entry 5: anon column read of `data_quality_flags`) | writer-side minimisation (option A); RLS `analytics_read` unchanged; if option B, owner-only RLS via the `allocator_equity_derived` precedent and rls-policy-auditor |
| V5 Input Validation | yes (Entry 2) | DB CHECK on `venue_server`; the three normalisers remain the primary control |
| V6 Cryptography | no | - |
| V7 Error Handling and Logging | yes (Entries 1, 4, 5) | key names only; no server value, venue text or exception text in a log or an error body (T-225 posture); fixed `Mt5ServerMismatchError` message |
| V8 Data Protection | yes (Entry 5) | traded-symbol strings are the exposure; counts only on the public row |

### Known Threat Patterns
| Pattern | STRIDE | Standard Mitigation |
|---------|--------|---------------------|
| An anon visitor reads a published strategy's traded symbols from `data_quality_flags` | Information Disclosure | store counts, log names (option A) |
| A future writer inserts a non-normalised server and forks an account identity | Tampering | the normal-form CHECK |
| A wizard copy string echoes user-supplied server text | Information Disclosure | static copy, no interpolation (as `KEY_MT5_SERVER_UNKNOWN`) |
| A log line leaks venue text via an exception message | Information Disclosure | class name only; sentinel-string test |

## Project Constraints (from CLAUDE.md)

- Never run PROD/TEST writes from here; the worktree CLI is linked to PROD; marker query first for any SQL that writes (`SELECT shobj_description(oid, 'pg_database') ...`). This phase's research touched no shared database; a scratch local PG16 cluster was created and removed for two probes.
- Migrations auto-apply TEST then PROD on merge with NO human stop; every review happens BEFORE the merge; never edit `supabase-migrate.yml`; revert the merge on a TEST-apply refusal. A migration carries no data-reading `DO` guard.
- A new `supabase/tests` arm or file moves several censuses: grep them all. `ARMS_FLOOR`/`FILES_FLOOR`/`WAIVED_CEILING` are read by symbol from `scripts/mutation-floors.mjs`, never restated; `WAIVED_CEILING` stays 0 (no waiver, fix the cause).
- SQL gates: RAISE `TEST FAILED (<arm>)`, every arm seeds its own rows, handlers record SQLSTATE only (R1), comment-stripped `pg_get_functiondef` (R2), `RED-UNDER` + `RED-UNDER-M`.
- CHANGELOG entry for every ship (repo vocabulary: Fixed, Added, Changed, Removed, Tests, Notes, Security, Root cause, Why), written before the push in the same commit as the VERSION bump (`chore(release): vX.Y.Z.B - <name>`); VERSION and package.json byte-equal; no skip-trailer token even to deny it; no credential-shaped literal in CHANGELOG prose.
- TODOS rule (b): the ship deletes every `TODOS.md` entry it closes and names them in the CHANGELOG; LOW and Info survivors are not booked in `TODOS.md`.
- A ship branch changes nothing under `.planning`; verification uses `verified_at_sha` + `drift_subjects`, never `covered_digest`/`covered_files`.
- Analytics changes: pytest only from `analytics-service/`; mypy strict clean before push; never `importlib.reload` in tests; `grep -a`.
- Design system and AGENTS.md ("This is NOT the Next.js you know"): the only UI change is wizard copy text; read `DESIGN.md` and the relevant `node_modules/next/dist/docs/` guide only if a component (not just the copy table) changes.
- No AI-authorship trailers in commits; never mention context budget.

## Sources

### Primary (HIGH confidence): opened this session
- `.planning/phases/265-.../265-CONTEXT.md`, `.planning/ROADMAP.md` "### Phase 265", the six `TODOS.md` entries.
- `analytics-service/routers/exchange.py` (992-1019 and the `MT5_SERVER_UNKNOWN` pre-check), `services/mt5_client.py` (1041-1110), `services/mt5_probe.py` (285-360), `services/ingestion/mt5.py` (150-175, 385-450), `services/ingestion/long_fetch.py` (440-540), `routers/process_key.py` (2060-2140), `services/closed_sets.py` (60-135), `services/job_worker.py` (1372-1603 `classify_exception`, 2241 owned-key predicate, 3380-3590 flag stamp, 6607-6650, 8440-8830 key-mode and MTM passes, 13355-13395 prestamp), `services/binance_sync_flags.py` (whole file), `services/exchange.py` (100-125, 370-470, 470-520, 1195-1245, 3220-3265), `services/analytics_runner.py` (305-330, 2336-2362, 2438-2452, 2466-2530), `services/stitch_composite.py` (84-130, 339-390).
- Tests opened: `test_mt5_validate.py` (1090-1200), `test_mt5_validation_park.py` (575-640), `test_mt5_validate_parity.py` (905-975), `test_ingestion_mt5.py` (440-490), `test_validate_key_venue_transient.py` (600-700), `test_raw_5xx_census.py` (270-330), `test_process_key_permanence_plumbing.py`, `test_mt5_server_known.py`, `test_sync_trades_store_truth.py` (1-345, 505-545, 695-832, 960-975), `test_binancefills_cursor.py`, `test_binancefills_e2e.py`, `test_csv_analytics_runner.py`, `test_derive_broker_dailies_dualmode.py`, `test_mtm_single_key.py` (grep of every `mtm_gated_reason` assertion).
- Frontend: `src/lib/wizardErrors.ts` (100-160, 2060-2130, 5490-5535, 6625-6760, 6835-6960, 7020-7060), `src/lib/factsheet/headline-basis.ts` (100-300), `src/lib/factsheet/composite-read-path.ts` (418-440, 611-660, 805-915, 1085-1150), `src/lib/wizardKeyRosters.test.ts`, `src/lib/seam-venue-vocabulary.invariant.test.ts`, `tests/lib/validate-key-venue-transient-parity.test.ts`, `src/__tests__/options-cash-wallet-withhold.census.test.ts` (1-80).
- SQL: `supabase/migrations/20261123180000_api_keys_venue_server.sql`, `20261123180100_swap_account_slot.sql`, `20261126140500_api_keys_venue_server_index.sql`, `down/20261123180000-rollback.sql`, `supabase/schema/functions/swap_account_slot.sql`, `supabase/schema/baseline.sql` (18556, 21051), `supabase/tests/test_swap_account_slot.sql`, `test_api_keys_venue_identity_uniq.sql` (6v arms, setup line 68), `test_strategy_analytics_anon_grants.sql`, `test_compute_job_seed_hold.sql` (333).
- Tooling: `scripts/lint-sql-gates.mjs` (R2), `scripts/lint-migration-data-dependence.mjs` (header), `scripts/mutation-floors.mjs` (symbol lines), `scripts/mutation-runner/GRAMMAR.md`, `src/__tests__/mutation-runner-floors.test.ts`, `gate-family-meta.test.ts`, `mutation-annotation-parser.test.ts`, `lint-sql-gates.test.ts`, `.github/workflows/ci.yml` (job list, mypy step), `.github/workflows/migration-policy.yml`.
- Measured by probe: a scratch local PG16 cluster, `en_US.UTF-8`, torn down; results quoted in Entry 2.

### Secondary (MEDIUM confidence)
- None used. No web or Context7 lookup was needed: every claim is about this repo's own code or a local measurement.

### Tertiary (LOW confidence)
- Items tagged `[ASSUMED]` in the Assumptions Log.

## Metadata

**Confidence breakdown:**
- Standard stack: HIGH, no new packages.
- Architecture: HIGH, every seam opened; the two PENDING rulings are researched on all branches.
- Pitfalls: HIGH for the CHECK naming order (measured on PG16) and the `owned_after` scope trap (read in source); MEDIUM for the exact set of pytest files that move under symbol option A (grep-derived, to be re-measured by running pytest).

**Research date:** 2026-12-06
**Valid until:** 2026-12-13 for census numbers (parallel phases edit `mutation-floors.mjs` and its mirrors); the seams themselves are stable for about 30 days.
