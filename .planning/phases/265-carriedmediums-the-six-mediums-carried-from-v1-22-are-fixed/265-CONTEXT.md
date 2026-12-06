# Phase 265: CARRIEDMEDIUMS — the six MEDIUMs carried from v1.22 are fixed or ruled - Context

**Gathered:** 2026-12-06
**Status:** Ready for planning

<domain>
## Phase Boundary

Six independent MEDIUM `TODOS.md` entries carried out of v1.22. Each is fixed with a test that is RED on the pre-fix code (PROOF-01), or closed by a dated founder ruling. Each closed entry is deleted from `TODOS.md` in the shipping PR and named in its CHANGELOG entry (TODOS rule b). Nothing outside the six entries is in scope.

| Entry | Area | Fix shape |
|---|---|---|
| `[225-MT5-SERVER-MISMATCH-TRANSIENT-COPY]` | analytics `routers/exchange.py`, `services/ingestion/mt5.py`, `services/closed_sets.py`, `src/lib/wizardErrors.ts` | see "MT5 server mismatch" below |
| `[225-VENUE-SERVER-NORMALISED-CHECK]` | migration on `public.api_keys` | CHECK constraint |
| `[225-SWAP-LOCKSET-PIN]` | `supabase/tests/test_swap_account_slot.sql` | static source arm + RED-UNDER |
| `[251-FLAG-WRITE-FAILURE-LOG]` | `run_sync_trades_job` in `services/job_worker.py` | ERROR log naming the keys |
| `[253-BINANCE-SYMBOLS-ON-PUBLIC-FLAGS]` | `services/exchange.py`, `services/binance_sync_flags.py`, `services/job_worker.py`, `services/analytics_runner.py` | see "Symbol lists on the public flags" below |
| `[252-SINGLEKEY-OPTIONS-CASH]` | single-key `derive_broker_dailies` in `services/job_worker.py` | stamp the existing options-book reason |

</domain>

<decisions>
## Implementation Decisions

### MT5 server mismatch (`[225-MT5-SERVER-MISMATCH-TRANSIENT-COPY]`)
- Founder ruling 2026-12-06, verbatim: "New retryable message (Recommended)". A new distinct, still-retryable code with static copy that says the broker reported a different server than the one entered and asks the user to check it; never `{valid: true}`, never a permanent blame. The worker resync keeps the transient disposition; its failure message names the server mismatch. — **Reversibility:** costly — a new wire code and user-facing copy across Python and TypeScript rosters.

### Symbol lists on the public flags (`[253-BINANCE-SYMBOLS-ON-PUBLIC-FLAGS]`)
- Founder ruling 2026-12-06, verbatim: "Counts only on public row (Recommended)". The public `data_quality_flags` row carries a count per symbol-list key (and per `*_samples` key), the symbol names go to the operator log only, no migration. — **Reversibility:** costly — changes the stored shape of seven flag keys that carry logic and tests read.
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

</decisions>

<code_context>
## Existing Code Insights

### Reusable Assets
- `MTM_REASON_OPTIONS` and `mark_to_market_available` in `analytics-service/services/stitch_composite.py`; `isOptionsCashWalletBook` / `OPTIONS_CASH_WALLET_REASON` in `src/lib/factsheet/headline-basis.ts`.
- `normalise_venue_server` (`analytics-service/services/account_identity.py`) and `normaliseVenueServer` (`src/lib/venue-identity.ts`), both replaying `tests/fixtures/venue_server_identity.json`; `api_keys_venue_server_valid` (migration 20261123180000).
- `swap_account_slot` (migration 20261123180100; the lock query near its step 2) and its gate `supabase/tests/test_swap_account_slot.sql` (49 `RED-UNDER` lines today).
- `_stamp_phase2_flags` and its `except` arm in `run_sync_trades_job` (`services/job_worker.py`).
- `BINANCE_SYNC_FLAG_KEYS` / `_SYMBOL_LIST_KEYS` / `carry_binance_sync_flags` in `services/binance_sync_flags.py`; `_record_dq_flag` writers in `services/exchange.py`.
- The MT5 `except Mt5AccountMismatchError` arms in `routers/exchange.py` (`validate_key`) and `services/ingestion/mt5.py`; the wire-code-to-wizard-code table and copy cards in `src/lib/wizardErrors.ts` (`KEY_MT5_SERVER_UNKNOWN` is the nearest sibling).

### Established Patterns
- SQL gates: `supabase/tests/test_*.sql`, RAISE `TEST FAILED (<arm>)`, every arm seeds its own rows, handlers record SQLSTATE only (R1), comment-stripped `pg_get_functiondef` for source arms (R2), `RED-UNDER` annotations for `sql-mutation`. A new arm or file moves several censuses (floors in `scripts/mutation-floors.mjs` and others): grep them all.
- Migrations auto-apply TEST then PROD on merge; migration-reviewer and rls-policy-auditor must be clean before merge; the baseline re-dump PR afterwards is pre-authorized.
- Analytics changes: pytest from `analytics-service/`, mypy strict clean before push.

### Integration Points
- The single-key reason rides the existing prestamp (`_prestamp_flags["mtm_gated_reason"]`) and the CSV rebuild's carry in `analytics_runner.py` (`_mtm_reason` with the `_was_composite` exclusion).

</code_context>

<specifics>
## Specific Ideas

- Each TODOS entry names its own gate; the plans meet at least that gate.
- MT5 / Binance / Deribit behaviour: consult the venue API docs where the fix depends on venue semantics.

</specifics>

<deferred>
## Deferred Ideas

None — discussion stayed within phase scope.

</deferred>
