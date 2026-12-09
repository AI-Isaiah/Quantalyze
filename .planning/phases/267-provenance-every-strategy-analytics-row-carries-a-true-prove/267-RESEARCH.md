# Phase 267: PROVENANCE - Research

**Researched:** 2026-12-10
**Domain:** analytics-service Python (the `series_completeness` stamp in `analytics_runner.py`, the sFOX combiner in `broker_dailies.py`), Postgres schema facts that bound the stamp's identity, pytest + mypy gates. No new packages, no migration, no UI change.
**Confidence:** HIGH on the code facts (every line cited was opened this session); MEDIUM on the "fails loud" interpretation (a design choice the planner must settle, see Open Questions).

<user_constraints>
## User Constraints (from CONTEXT.md)

### Locked Decisions
Copied from `267-CONTEXT.md` `## Implementation Decisions`. Items headed "Selected (direction, research must verify before the plan locks it)" are marked as such in the source and are verified or corrected below.

**Measured at HEAD (2026-12-10, before any decision)**
- PROD, read-only, marker query first (it named PRODUCTION), through the Supabase MCP: `strategy_analytics` holds 42 rows (one `count(*)` query: total 42, NULL 18). **18** have `series_completeness IS NULL`, not the 19 of 45 read on 2026-11-14. All 18 belong to the same class: `strategies.source = 'csv'`, `api_key_id IS NULL`, `status = 'archived'`, no `strategy_keys` members, **zero `csv_daily_returns` rows**, `computation_status = 'failed'`, `computation_error = 'Insufficient CSV history. At least 2 data points required.'`, and exactly one compute job each: `kind = compute_analytics_from_csv`, `status = failed_final`, `attempts = 1`, `error_kind = permanent`, `last_error = '400: Insufficient CSV history'`, created 2026-10-20. So the producer was already re-run once for every one of them, after the 2026-11-14 entry's premise, and it refused. The strategies were created on 2026-05-07 (7 rows) and 2026-05-21 (11 rows).
- The 24 non-NULL rows: 9 `user_supplied` (all `source = 'csv'`, keyless, no members), 9 `ledger_complete` and 4 `fill_derived_unproven` (all `source = 'wizard'`, keyed), 2 `composite_stitched` (`source = 'wizard'`, keyless, 3 `strategy_keys` members each, `composite` flag true).
- No composite row is NULL. The ROADMAP's "whether a composite row is re-stitched is a founder ruling at plan time" has no row to apply to, so no ruling is needed. If the close-time read finds a NULL composite row, that ruling is asked then.
- DEBT-06 premise does not hold at HEAD. `span_idx` is `pd.date_range(nav.index.min(), nav.index.max())` over the observed sFOX balance-history days, and `_sfox_rows_to_usd_value_series` emits no NaN values (it raises on a non-finite value). Out-of-span flow days are unioned only into `chain_idx` and are removed by `nav.reindex(span_idx)`. The function takes no requested span. So a leading or trailing gap is never counted today. [...] `combine_sfox_balance_history` is the only producer of `sampled_gapped`.

**DEBT-06 (pending founder ruling, asked 2026-12-10)**
- SC-3 and DEBT-06 say a late-start test fails first, which cannot happen at HEAD. Closing a requirement with no code fix changes what the phase delivers, so the founder rules on it. Recommendation sent: no production change; a pinning test (late-start and early-end accounts with flows outside the observed span stay `ledger_complete` with no `nav_coverage_gap_days`, beside an interior-hole arm that stays `sampled_gapped`); PROOF-01 RED shown on a neutered copy (`span_idx` widened to the flow union, the shape the finding described), restored from a byte backup and GREEN; the finding closed as already satisfied, with the evidence above. Planning for DEBT-05/07 and DEBT-02 does not depend on the answer.

**DEBT-02 outcome**
- No PROD write. The 18 NULL rows are named by the query that selects them, never by id (the repo is public and `.planning/` is tracked). The reason their producer cannot run: `compute_analytics_from_csv` has no input, because each strategy holds zero `csv_daily_returns` rows, and its own job (`compute_analytics_from_csv`, 2026-10-20) already ended `failed_final` / `permanent` with `400: Insufficient CSV history`. Re-running it would write another failed job and leave the row NULL. They have no key, so `derive_broker_dailies` does not apply. - **Reversibility:** one-way for the opposite choice. A backfill `UPDATE` would make a trust claim about inputs that do not exist, and the TODOS entry forbids it.
- The close-time read runs after the stamp fixes are deployed. Any NULL row it finds that has a runnable producer is re-produced through that producer. That is a PROD write through a product path, and it is reported.

**Decided autonomously**
- [Provenance identity] Selected (direction, research must verify before the plan locks it): 'A positive identity for a human-uploaded keyless series: the strategy row says it is a CSV upload (strategies.source = csv, set by the wizard CSV branch and csv-validate), carries no api_key_id, and has no strategy_keys members. Anything else stamps nothing, so the prior derive-stamped verdict survives by omission, and a keyless row outside the identity stays NULL and fail-closed' - a code-only change at one site; undoing it is a revert, and the next recompute re-stamps.
- [Provenance identity] research must confirm about strategies.source: writers (every place that sets source, and whether anything ever updates it); false positive (whether a source csv row can ever gain a key or strategy_keys members); false negative (whether a keyless human upload can carry another source and reach compute_analytics_from_csv; if so the identity must include it). `strategy_keys_api_key_id_fkey` is ON DELETE CASCADE, so membership vanishes in exactly the deleted-key case and cannot be the identity on its own.
- [Provenance identity] Agreement with Phase 142.2 D-15: 'Yes, and the plan must keep it so: a keyed fills-gapped perp whose key is deleted keeps its fill_derived_unproven verdict by omission and stays refused. A test arm pins it' - test-only constraint.
- [Provenance identity] Composite exclusion: 'strategy_keys membership read at run time, plus the positive identity above, which already excludes every composite (composites are source wizard). The composite flag stops being the deciding input for the user_supplied stamp. The other readers of _was_composite (the mtm reason carry and the by-basis clear) stay as they are. The DEBT-07 test carries an arm with the marker cleared AND zero members (the cascade case), so it cannot pass on the membership check alone' - the change is confined to the stamp decision; surgical scope per the ROADMAP.
- [Provenance identity] strategy_keys read failure: 'It fails loud and stamps nothing, never a guess' - matches the repo's fail-closed stamp rule; local.
- [Tests] 'Next to the existing tests of each function under analytics-service/tests, following their fixtures. Each DEBT-05 and DEBT-07 test fails first on today's code' - reversible test layout.

### Claude's Discretion
- Plan split, file names, and whether the strategy_keys read joins the existing `strategies` select or is a second query.

### Deferred Ideas (OUT OF SCOPE)
- Observation, not in scope: 8 of the 18 NULL rows carry a `returns_series` and 10 `strategy_analytics_series` rows computed on 2026-05-27 while `computation_status = 'failed'` and the strategy has no CSV input. Where that series came from is unmeasured. Whether any reader shows it is unmeasured too; research checks the reader side because it bears on "the row says truthfully".
- `DEF-142.2-15` (e) and (f): out of scope by the ROADMAP.
</user_constraints>

<phase_requirements>
## Phase Requirements

| ID | Description | Research Support |
|----|-------------|------------------|
| DEBT-05 | A recompute after an API key is deleted never stamps `user_supplied` on a broker-derived series; structural check, not a null test; a deleted-key test fails first | `strategies.source` is set once at INSERT and never updated (Q1a); a key-deleted broker strategy keeps `source='wizard'`, so a `source == 'csv'` leg excludes it. Test drives `run_csv_strategy_analytics` directly with the existing mock (Q2/Q3). |
| DEBT-06 | `nav_gap_days` counts interior holes only; a late-starting account is not `sampled_gapped`; a test fails first | **Premise refuted at HEAD** (independently re-measured, Q4). Deliver a pinning test + PROOF-01 neuter, no production change, pending the founder ruling. |
| DEBT-07 | The composite exclusion rests on structural identity, not the `composite` marker; marker-cleared recompute does not stamp | Marker is routinely gone after a broker derive prestamp (Q3). Identity = `source == 'csv'` AND `api_key_id` empty AND zero `strategy_keys` members. Two-arm test (Q3). |
| DEBT-02 | Every NULL `series_completeness` row is re-produced by its own producer or named with the reason it cannot be; never a backfill UPDATE | The 18 rows are the unproducible class per CONTEXT; this phase writes no PROD row. Close-time read recipe in Code Examples. |
</phase_requirements>

## Summary

The whole code change is one decision site in `analytics-service/services/analytics_runner.py` (`_stamp_user_supplied`, line 2529) plus one extra column on one `select` (line 1623) and, at most, one extra `strategy_keys` read. At HEAD the stamp is `not _is_broker_sourced and not _was_composite`. `_is_broker_sourced` is a pure `bool(api_key_id)` and `_was_composite` reads a flag blob that the broker derive's prestamp replaces with `{csv_source}` before this function runs, so neither says anything structural. The replacement identity is `source == 'csv'` AND no `api_key_id` AND zero `strategy_keys` members. Every claim CONTEXT asked research to verify holds: `source` is written once at INSERT by exactly the paths named below and is never UPDATEd by any SQL function, TS route or Python module in the repo; a human-uploaded keyless series is always a freshly INSERTed `source='csv'` row, so there is no false negative from `legacy`, `admin_import` or a wizard draft; and no product path gives a `csv` strategy a key or members, with one contrived exception (admin reject returns a csv strategy to `status='draft'`, where `set_wizard_composite_members` has no `source` check) that the membership leg exists to cover.

DEBT-06's premise is false at HEAD and I re-confirmed it independently with a run against the shared venv (leading and trailing out-of-span flows stay `ledger_complete` with no gap count; one interior hole gives `sampled_gapped` with 1). The deliverable is a pinning test beside the existing sFOX combine tests, with a PROOF-01 neuter.

The largest planning hazard is test-mock coupling, not production logic. The default strategy row in both mock families (`_csv_supabase_mock` in `test_analytics_runner.py:2971`, `_make_supabase_mock` in `test_csv_analytics_runner.py:32`) carries no `source`, so after the change those rows are "not the identity" and stamp nothing. That is the safe direction for the ~27 test files that call the runner, but it makes `test_csv_keyless_run_stamps_user_supplied` go red (needs `source: "csv"` on its row) and makes the two existing omission tests (`test_csv_keyed_run_omits...`, `test_csv_former_composite_keyless_omits...`) pass vacuously for the wrong reason. They must be re-aimed.

**Primary recommendation:** compute a `_is_csv_upload` candidate from the already-read strategy row (`source == "csv"` and no `api_key_id`), read `strategy_keys` only when that candidate is true (so no existing mock is touched except the one stamping test), stamp only when the read proves zero members, and leave `_is_broker_sourced` and `_was_composite`'s other two readers exactly as they are.

## Architectural Responsibility Map

| Capability | Primary Tier | Secondary Tier | Rationale |
|------------|-------------|----------------|-----------|
| Decide and write `series_completeness='user_supplied'` | Analytics worker (Python, service role) | Database (column + CHECK) | Only `run_csv_strategy_analytics` writes the keyless verdict; the column is a sibling key on the upsert payload, never in `data_quality_flags` |
| Structural identity inputs (`source`, `api_key_id`, `strategy_keys`) | Database | Analytics worker (reads them) | The facts live in rows; the worker must read them at run time, not infer them from a flag blob it rebuilds |
| Gate that refuses NULL / unknown verdicts | Frontend server (`strategyGate.ts`, admin approve) | Browser (wizard `SyncPreviewStep`) | Fail-closed consumer; unchanged by this phase |
| sFOX completeness verdict | Analytics worker (`combine_sfox_balance_history`, pure function) | - | Single producer of `sampled_gapped` |
| DEBT-02 close-time census | PROD read through Supabase MCP | Analytics worker (re-production, only if a runnable row appears) | Read-only; no UPDATE |

## Standard Stack

No new library. Everything is existing code and the pinned toolchain.

### Core
| Tool | Version | Purpose | Why Standard |
|------|---------|---------|--------------|
| pytest | 9.1.1 in the shared venv; CI installs `requirements-dev.txt` | Analytics-service tests | `[VERIFIED: /Users/helios-mammut/claude-projects/quantalyze/analytics-service/.venv/bin/pytest --version]` |
| mypy | `mypy==2.4.0` pinned; venv reports `mypy 2.4.0 (compiled: yes)` | CI strict type gate | `[VERIFIED: analytics-service/requirements-dev.txt:53]` and `[VERIFIED: .venv/bin/mypy --version]` |
| Python | 3.12 (CI `python-version: "3.12"`; venv 3.12.13) | Runtime | `[VERIFIED: .github/workflows/ci.yml:4781]` |
| `services.db` helpers | in repo | `db_execute`, `db_read_with_retry`, `rows`, `one` | The repo's own typed narrowing seam (`services/db.py:137`, `:252`, `:413`, `:425`) |

### Alternatives Considered
| Instead of | Could Use | Tradeoff |
|------------|-----------|----------|
| Second `strategy_keys` query, only when the candidate identity is true | PostgREST embed `strategy_keys(strategy_id)` in the existing `strategies` select | No embed of `strategy_keys` from `strategies` exists anywhere in `src/` or `analytics-service/` (grep returned only a comment), so it would be a first use with an untested relationship-resolution risk. The second query has two precedents (`account_identity.py:421-427`, `job_worker.py:15091-15097`) and, short-circuited on the candidate, touches no existing mock. **Use the second query.** |

**Installation:** none. **Package legitimacy:** this phase installs no external packages, so the `## Package Legitimacy Audit` is: none to audit, none removed, none flagged.

**Version verification:** `pytest 9.1.1`, `mypy 2.4.0`, Python 3.12.13 read from the shared venv on 2026-12-10.

## Architecture Patterns

### System Architecture Diagram

```
 key deleted (ON DELETE SET NULL)         human CSV upload
        |                                        |
 strategies.api_key_id = NULL            csv-finalize route -> finalize_csv_strategy_with_returns
 (source stays 'wizard')                          -> INSERT strategies (source='csv', api_key_id NULL)
        |                                        |
        |                                        +-> enqueue_compute_job('compute_analytics_from_csv')
        |                                        |
        +--- a job already queued, or the        |
             reconcile sweep, can still reach    |
             compute_analytics_from_csv          |
                     \                          /
                      v                        v
        job_worker.run_compute_analytics_from_csv_job (job_worker.py:4004)
                              |
                run_csv_strategy_analytics(strategy_id)   analytics_runner.py:1580
                              |
        select strategies row (id,user_id,api_key_id,...,+ source)      :1621-1625
                              |
        _is_broker_sourced = bool(api_key_id)        <- unchanged (densify policy, NaN reinstatement)
        _is_csv_upload_candidate = source=='csv' and not api_key_id     <- NEW
                              |
        ... compute metrics, build data_quality_flags ...
                              |
        candidate? --no--> stamp nothing (derive-stamped verdict survives by OMISSION)
            | yes
        read strategy_keys WHERE strategy_id = ? LIMIT 1               <- NEW, fail-loud
            | rows present --> stamp nothing
            | zero rows ------> payload["series_completeness"] = "user_supplied"
                              |
        upsert strategy_analytics ON CONFLICT strategy_id  (PostgREST projects only payload keys)
```

### Recommended Project Structure
No new files in `src/`. Test files only, next to their siblings:
```
analytics-service/
├── services/analytics_runner.py          # the one decision site + one select column
└── tests/
    ├── test_analytics_runner.py          # stamp tests live here (lines 3265-3500); add DEBT-05/07 arms here
    └── test_broker_dailies.py            # sFOX verdict tests (lines 1136-1175); add DEBT-06 pins here
```

### Pattern 1: omission is the preservation mechanism
**What:** The verdict is a sibling key on the upsert payload written only when the stamp decision is true; a PostgREST upsert projects only the payload's keys, so omitting it preserves whatever the derive wrote. `[VERIFIED: analytics-service/services/analytics_runner.py:2577-2584]` and CONTEXT's "executed against TEST in plan 142.2-04".
**When to use:** every non-identity path. Do not add a "clear" or a default.
**Example (current, quoted verbatim):**
```python
# Source: analytics-service/services/analytics_runner.py:2529
            _stamp_user_supplied = not _is_broker_sourced and not _was_composite
```
```python
# Source: analytics-service/services/analytics_runner.py:2577-2584
                if _stamp_user_supplied:
                    # MT5-12: the ONE site in this file that writes the verdict. A
                    ...
                    payload["series_completeness"] = "user_supplied"
```

### Pattern 2: short-circuited second read
Read `strategy_keys` only inside the branch where the candidate identity is already true. Illustrative shape, `[ASSUMED]` (a design proposal, not existing code; mypy-strict-typed through `rows`):
```python
_is_csv_upload = (
    isinstance(_strategy_row, dict)
    and _strategy_row.get("source") == "csv"
    and not _is_broker_sourced
)
...
_stamp_user_supplied = False
if _is_csv_upload:
    def _read_members() -> list[dict[str, Any]]:
        return rows(
            supabase.table("strategy_keys")
            .select("id")
            .eq("strategy_id", strategy_id)
            .limit(1)
            .execute()
        )
    try:
        _stamp_user_supplied = not await db_read_with_retry(_read_members)
    except Exception:
        logger.error("...", exc_info=True)   # loud, stamp nothing
```
Typing note: `rows` narrows `resp.data` (`services/db.py:413-422`); `db_read_with_retry` retries only a transient 504 / ReadTimeout (`services/db.py:252-260`).

### Anti-Patterns to Avoid
- **Re-deriving `_is_broker_sourced` from `source`.** It also drives `densify_policy` (`analytics_runner.py:2271`) and the NaN reinstatement (`:2129`). After a key deletion `api_key_id` is NULL so a recompute already loses the broker densify path; that is a separate, pre-existing behaviour and out of scope (note it, do not touch it).
- **Stamping because the verdict "is currently NULL".** The existing docstring forbids it: it would promote a keyed fills-gapped perp (D-15). `[VERIFIED: analytics_runner.py:2509-2514]`
- **Making `_was_composite` the identity.** After a broker derive the prestamp replaces `data_quality_flags` with `{csv_source}`, so the marker is gone on exactly the path where DEBT-07 matters. `[VERIFIED: job_worker.py:14217-14219]`: "The finalizer's Finding-5 clear is DEAD on the broker route (its `_was_composite` reads the data_quality_flags THIS prestamp already replaced with {csv_source})".
- **Touching the other `_was_composite` readers** (`mtm_gated_reason`/`mtm_degrade_reason` carry at `:2365`/`:2371`, `_clear_stale_by_basis` at `:2494`). CONTEXT keeps them.

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| Narrowing a PostgREST response for mypy strict | `resp.data[0]` indexing | `rows()` / `one()` from `services.db` | The repo's typed seam; raw indexing fails `--strict` |
| Transient-read retry | a hand loop | `db_read_with_retry` | Bounded, classifies 504/ReadTimeout only |
| Member existence | a count RPC or SQL function | `select("id").eq("strategy_id", ...).limit(1)` on `strategy_keys` | Two existing readers; no migration needed (no PROD apply coupling, V-3 not triggered) |
| A "former composite" memory | a new column or flag | `source` + `strategy_keys` membership | Both already exist; the flag is the thing being replaced |

**Key insight:** a stored marker that the same function rebuilds wholesale is not provenance. The identity must come from rows the function does not write.

## Runtime State Inventory

Not a rename/refactor/migration phase (a surgical stamp fix). The one runtime-state item is the PROD NULL population, handled under DEBT-02; nothing else is stored under a renamed string.

| Category | Items Found | Action Required |
|----------|-------------|------------------|
| Stored data | 18 PROD `strategy_analytics` rows with NULL verdict, all unproducible per CONTEXT | None this phase; close-time read re-measures |
| Live service config | None - verified: no cron, workflow or flag keys on the stamp logic | None |
| OS-registered state | None - verified: no OS registration names `_stamp_user_supplied` | None |
| Secrets / env vars | None | None |
| Build artifacts | None (Python is deployed from source on Railway) | The close-time read must wait for the Railway analytics deploy of the fix |

## Common Pitfalls

### Pitfall 1: the default mock rows have no `source`
**What goes wrong:** `_csv_supabase_mock` builds `{"id": "s1", "user_id": "u1"}` (`test_analytics_runner.py:3000-3003`) and `_make_supabase_mock` builds `{"id": "s", "user_id": "u", "api_key_id": None}` (`test_csv_analytics_runner.py:70`). After the change both read "not the identity".
**Why it matters:** `test_csv_keyless_run_stamps_user_supplied` (`:3303`) goes RED (correctly, until its row carries `source: "csv"`); `test_csv_keyed_run_omits_series_completeness_from_every_payload` (`:3332`) and `test_csv_former_composite_keyless_omits_series_completeness` (`:3366`) keep passing but no longer prove what their docstrings say.
**How to avoid:** put `source: "csv"` on the stamping test's row; give the keyed test a row that is otherwise identity-true (`source: "csv"` is wrong for a keyed row; use `source: "wizard"`, `api_key_id: "key-1"`); rewrite the former-composite test into the two DEBT-07 arms. Run each neutered, see RED.
**Warning signs:** a green omission test whose row has no `source` key.

### Pitfall 2: `_csv_supabase_mock` routes every table to one mock
`sb.table.return_value = table_mock` (`:2981`): a `strategy_keys` read hits the same `select_chain.eq.return_value` as `strategy_analytics`, so `.limit(1).execute().data` is an auto-MagicMock (truthy, `rows()` drops it). A members arm must replace `sb.table` with a name router (the pattern at `_make_broker_supabase_mock`, `test_csv_analytics_runner.py:948-1016`). The zero-members arm must return `data=[]` explicitly, not rely on the default.

### Pitfall 3: an arm that passes on one leg only
The DEBT-07 composite cases each need to bite on a different leg: (a) `source='csv'`, keyless, marker cleared, members present, must not stamp (membership leg); (b) `source='wizard'`, keyless, marker cleared, zero members (the cascade case), must not stamp (source leg). A single "composite" arm cannot tell which leg is doing the work. PROOF-01 must neuter each leg separately and show the matching arm RED.

### Pitfall 4: failure to stamp is invisible
A NULL verdict on a genuine human upload is fail-closed (the gate refuses until the next recompute) and no test of the happy path will notice. The read-failure arm must assert the loud signal AND that the run still completes AND that no verdict key is in any payload.

### Pitfall 5: stale line numbers in the TODOS entry
`DEF-142.2-15` cites `analytics_runner.py:1564` and `:1500`; at HEAD the real sites are `:1642` (`_is_broker_sourced`), `:2363` (`_was_composite`), `:2529` (`_stamp_user_supplied`). Anchors in PLAN.md must use symbols or re-measured lines (`plan-anchor-verify` re-resolves every `file:line` a pending PLAN.md asserts).

### Pitfall 6: the vacuity trap on "fails first"
DEBT-05's "deleted key" test must be shaped so it fails on today's code. Today: `api_key_id: None`, `source: "wizard"`, no marker -> stamps `user_supplied` -> a test asserting "no `series_completeness` in any payload" is RED. Verify RED on the unmodified function before writing the fix.

## Code Examples

### Q1a - writers of `strategies.source` (all verified, none updates it)

`[VERIFIED: supabase/migrations/20260723172032_mt5_exchange_boundary_checks.sql:126-141]` the CHECK admits exactly: `'legacy'`, `'wizard'`, `'admin_import'`, `'allocator_connected'`, `'csv'`, `'okx'`, `'binance'`, `'bybit'`, `'deribit'`, `'sfox'`, `'mt5'`. `[VERIFIED: src/lib/strategy-sources.ts:19-31]` mirrors the same eleven.

INSERT writers (the only places a value is chosen):

| Writer | Value | Keyed? | Evidence |
|--------|-------|--------|----------|
| `finalize_csv_strategy_with_returns` (human CSV upload, the only producer of keyless human series) | `'csv'` | no | `20260819151000_csv_finalize_fold_guard1_null_safe.sql:393-402`: `p_user_id, p_strategy_name, p_terminal_status, 'csv',` |
| `create_wizard_strategy_for_key` / earlier `create_wizard_strategy` | `'wizard'` | yes | `20260826130000_create_wizard_strategy_for_key.sql:234-244`: `'draft', 'wizard',`; same literal in each earlier redefinition (grep `'draft', 'wizard'`) |
| `add_wizard_composite_key` (composite draft) | `'wizard'` | no (`api_key_id` omitted) | `20260710180000_wizard_composite.sql:112-122` |
| `/api/admin/partner-import` | `'admin_import'` | no | `src/app/api/admin/partner-import/route.ts:784-798`; inserts name/status `draft`/`is_example` only, no `csv_daily_returns`, no analytics |
| `StrategyForm.tsx` legacy create | column default `'legacy'` (payload omits `source`) | optional | `src/components/strategy/StrategyForm.tsx:277-303`; `20260411103316_wizard_source_column.sql:76`: `ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'legacy'` |
| teaser anchor row | default `'legacy'` | no | `20260515095804_teaser_anchor_strategy.sql:78-90` |

UPDATE writers: **none changes `source`.** Searched: every `UPDATE strategies` in `supabase/migrations` (the finalize RPC sets name/description/category/types/markets/exchanges/leverage/aum/max_capacity/status only, `20260716130500_finalize_terminal_status_param.sql:149-161`; sanitize sets name/description/codename/contact/partner_tag/review_note only, `20260515114310:456-463`); no `SET source` anywhere (grep returned nothing). TS `.from("strategies").update(`: `create-with-key/route.ts:2755` (`asset_class`), `[id]/ownership/route.ts:386` (`capital_ownership`), `[id]/name/route.ts:203` (`name`), `admin/strategy-review/route.ts:285-287` (`{ status: "published", review_note: null }` or `{ status: "draft", review_note: ... }`), `finalize-wizard/route.ts:1373,2121` (`asset_class`, `capital_ownership`), `csv-finalize/route.ts:588-625` (description, category_id, strategy_types, subtypes, markets, supported_exchanges, leverage_range, aum, max_capacity), `keys/sync/route.ts:333` (`asset_class`), `StrategyActions.tsx:27` (`status`, `review_note`), `ApiKeyManager.tsx:917` (`api_key_id`). Python: `process_key.py:2478` and `long_fetch.py:688` write `fingerprint` only. `guard_wizard_draft_updates` only guards a wizard draft leaving `(wizard, draft)` (`20260515114310:116-146`).

Residual: no DB rule makes `source` immutable, so an owner writing their own row through PostgREST under `strategies_update` RLS could change it. That is a self-inflicted edit of one's own row, not a product path. `[VERIFIED: 20260410225610_sec005_follow_ups.sql:102-106]` (`USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid())`).

### Q1b - can a `source='csv'` strategy gain a key or members? (false positive)

- **Key:** the only UI that writes `strategies.api_key_id` post-create is `ApiKeyManager` (`ApiKeyManager.tsx:917`), and the edit page renders it only when `strategy.source !== "csv"`: `[VERIFIED: src/app/(dashboard)/strategies/[id]/edit/page.tsx:195-198]` `strategy.source === "csv" ? (<CsvStrategyEditNote />) : (<><ApiKeyManager`. `finalize_wizard_strategy` and `create_wizard_strategy_for_key` require `source = 'wizard'` (`20260826130000:197`, `20260716130500:137`: `IF v_current_source <> 'wizard' THEN`). DB trigger `check_strategy_api_key_ownership` checks owner coherence only, not `source` (`20260410225610_sec005_follow_ups.sql`, STEP 3). So a csv strategy gains a key only through a direct owner PostgREST write.
- **Members:** `set_wizard_composite_members` selects `FROM strategies WHERE id = p_strategy_id AND user_id = p_user_id AND status = 'draft'` and requires `api_key_id IS NULL`, **with no `source` predicate** (`20260712120000_wizard_composite_members_invalidate_analytics.sql:104-121`). A csv strategy is created at `pending_review` or `private` (`p_terminal_status`), never `draft`, but admin reject writes `{ status: "draft", ... }` (`strategy-review/route.ts:285-287`). So a rejected csv strategy can, through `/api/strategies/composite/set-members`, gain members. `strategy_keys` also has an `owner_id = auth.uid()` `FOR ALL` RLS policy (`20260710120000_strategy_keys.sql:123-127`). This is the contrived-but-reachable false-positive path, and it is exactly why the identity needs the membership leg and not `source` alone.
- Key-then-delete on a csv row (direct PostgREST only) would re-stamp `user_supplied` after a keyed phase. Accepted residual, not reachable from any UI; record it, do not build for it.

### Q1c - can a keyless human upload carry a source other than `csv`? (false negative)

No. `[VERIFIED: src/lib/wizard/draft-query.ts:126-133]`: "there is no such thing as a CSV wizard draft: the only writers of `strategies.source='wizard'` are `create_wizard_strategy` (api_key_id NOT NULL) and `add_wizard_composite_key` (api_key_id NULL). The CSV branch finalizes into a NEW `source='csv'` row (`finalize_csv_strategy_with_returns`, migration 20260819120000)". The csv-finalize replay lookup also pins `.eq("source", "csv")` (`csv-finalize/route.ts:1240`). `admin_import` rows carry no returns (above). `legacy` has no CSV upload writer left in `src/components/strategy` (only `CsvStrategyEditNote.tsx`) and no TS file other than `csv-finalize` enqueues the csv kind. PROD agrees: all 9 `user_supplied` rows and all 18 NULL rows are `source='csv'` (CONTEXT, PROD read 2026-12-10). The wizard rows with `api_key_id` NULL (orphaned by SET NULL, or a composite) are never a human upload, so the identity excluding them is the intended behaviour. **No change to the identity is needed.**

### Q2 - enqueuers of `compute_analytics_from_csv`

Complete census (TS, Python, SQL), each opened:

| # | Enqueuer | Evidence | Can it run for a strategy whose key was deleted while strategy-scoped `csv_daily_returns` remain? |
|---|----------|----------|------|
| 1 | csv-finalize route, `enqueueCsvAnalyticsAfter` | `csv-finalize/route.ts:2067-2070` `p_kind: "compute_analytics_from_csv"` | No. Only the new `source='csv'` row, which has no key to delete. |
| 2 | Derive follow-on `_enqueue_csv_analytics` | `job_worker.py:14390-14422`; `JOB_CHAIN_FOLLOW_ON["derive_broker_dailies"] = ("compute_analytics_from_csv",)` `:1164` | **Yes, by a race.** A pending or `failed_retry` follow-on job claimed after the key is deleted runs with `api_key_id` NULL. The derive itself is gated on `api_key_id IS NOT NULL`, so no new chain starts after deletion. |
| 3 | `sync_trades` follow-on | `job_worker.py:3751-3756` `_follow_on_kind = JOB_CHAIN_FOLLOW_ON["sync_trades"][0]` (which is `derive_broker_dailies`, then rule 2) | Same race as 2. |
| 4 | Cron re-sync | `routers/cron.py:1413-1418` enqueues `derive_broker_dailies`, never the csv kind directly | Same as 2; keyless strategies are not selected. |
| 5 | Key-mode linked recompute | `job_worker.py:5800-5820` enqueues `derive_broker_dailies`, selected by `strategies.api_key_id = <this key>` | No (needs the key). |
| 6 | Ledger-refresh fan-out SQL | `20260924120000_ledger_fanout_failure_count.sql:605-615` (joins `api_keys ak ... COALESCE(ak.is_active, TRUE)`, kind `derive_broker_dailies`) | No new csv job without a key. |
| 7 | `reconcile_dropped_enqueue_sweep` (pg_cron, hourly `35 * * * *`) | `20260819150000_reconcile_sweep_readmit_attempt_ceiling.sql:366-417`: strategies with `csv_daily_returns` rows, **no non-orphan-reaped compute job**, **no analytics row** in `computing/complete/complete_with_warnings/failed`, no `strategy_keys`, last dailies write over an hour old | **Yes, narrowly.** Any `status <> 'archived'` strategy (keyed or not) that has dailies but never got a job or analytics row. It does not check `api_key_id`. |
| 8 | Admin | `src/app/api/admin/compute-jobs/route.ts` is a list endpoint only (`:83` reads `kind` as a filter) | No enqueue. |

`first-hop-sweep` (`20261124120400_first_hop_enqueue_sweep.sql`) enqueues `sync_trades` for keyed strategies with no dailies, not the csv kind.

**Which path a DEBT-05 test should drive:** none of the above needs to be reproduced end to end. The handler `run_compute_analytics_from_csv_job` (`job_worker.py:4004`) only calls `run_csv_strategy_analytics(strategy_id)`, and the decision depends only on the row that function reads. Drive `run_csv_strategy_analytics` directly with the deleted-key row (`source: "wizard"`, `api_key_id: None`, plus a prior-derive flag blob), exactly as the existing tests do (`test_analytics_runner.py:3303-3329`). Path 2 (a queued follow-on claimed after deletion) is the realistic story to put in the test docstring; path 7 is the second.

### Q3 - the stamp today, its tests and fixtures

`[VERIFIED: analytics_runner.py:1621-1625]`
```python
    strategy_result = await db_execute(
        lambda: supabase.table("strategies")
        .select("id, user_id, api_key_id, returns_denominator_config, asset_class")
        .eq("id", strategy_id)
        .single()
        .execute()
    )
```
`[VERIFIED: analytics_runner.py:1641-1644]`
```python
    _strategy_row = strategy_result.data
    _is_broker_sourced = bool(
        isinstance(_strategy_row, dict) and _strategy_row.get("api_key_id")
    )
```
`[VERIFIED: analytics_runner.py:2363]` `_was_composite = bool(existing_flags.get("composite"))`, with `existing_flags` read at `:2114-2125` from `strategy_analytics.data_quality_flags` via `.maybe_single()`. `[VERIFIED: analytics_runner.py:2494]` `_clear_stale_by_basis = _was_composite`.

Existing tests (all under `analytics-service/tests/test_analytics_runner.py`):
- `_csv_supabase_mock(rows, *, existing_flags, strategy_row=None)` `:2971`; default strategy row `{"id": "s1", "user_id": "u1"}` (`:3014-3019`); one shared `table_mock` for every table; `sb.upserts` records every upsert payload; `.rpc` inert.
- `_completion_upsert` `:3283`, `_assert_no_verdict_anywhere` `:3292`, `_clean_metrics_result` `:3027`, `_CSV_ROWS_3D` `:3276`.
- `test_csv_keyless_run_stamps_user_supplied` `:3303`; `test_csv_keyed_run_omits_series_completeness_from_every_payload` `:3332` (row `api_key_id: "key-1"`); `test_csv_former_composite_keyless_omits_series_completeness` `:3366` (`existing_flags={"csv_source": True, "composite": True}`); four failure-arm omission tests `:3402-3500`.
- Patch idiom: `patch("services.analytics_runner.get_supabase", return_value=sb)`, `patch("services.analytics_runner.get_benchmark_returns", new=AsyncMock(return_value=([], False)))`, `patch("services.analytics_runner.compute_all_metrics", return_value=_clean_metrics_result())`.
- Second fixture family `test_csv_analytics_runner.py`: `_make_supabase_mock` `:32` (default row `{"id": "s", "user_id": "u", "api_key_id": None}`) and `_make_broker_supabase_mock` `:948` (per-name table router, memoised). `test_wealth_returns_census.py:43-46` and `test_failed_status_logged.py:64` import `_make_broker_supabase_mock` and `_ALLOC_CFG_SIMPLE_ACTIVE` from it, so a change to either helper's signature or defaults moves them.

Recommended new arms (all in `test_analytics_runner.py`, each RED on today's code first):
1. **DEBT-05 / D-15:** row `{"id","user_id","api_key_id": None,"source":"wizard"}`, existing flags `{"csv_source": True}` -> run completes, `_assert_no_verdict_anywhere`. Today: stamps `user_supplied` -> RED. Docstring ties it to D-15: a keyed fills-gapped perp (`fill_derived_unproven`) whose key was deleted must stay refused.
2. **DEBT-07 membership leg:** `source:"csv"`, keyless, flags with NO `composite` marker, `strategy_keys` router returns one row -> no verdict anywhere.
3. **DEBT-07 cascade leg:** `source:"wizard"`, keyless, marker cleared, `strategy_keys` returns `[]` -> no verdict anywhere.
4. **Positive control:** `source:"csv"`, keyless, `strategy_keys` returns `[]` -> `user_supplied` (the existing `:3303` test, with the new row).
5. **Read failure:** `strategy_keys` read raises -> run still completes, no verdict key, loud log asserted (`caplog`).
6. **Short-circuit pin:** a keyed row, and a `wizard` row, never call `table("strategy_keys")` (guards the blast-radius claim).

Phase 142.2 D-15 and key deletion: today a deleted key turns a keyed row keyless, which flips `_stamp_user_supplied` true and promotes a `fill_derived_unproven` series into the gate's allow-list (the exact thing `analytics_runner.py:2509-2514` forbids). Under the new identity the row is `source='wizard'`, so the verdict is omitted and the derive-stamped `fill_derived_unproven` survives (and stays refused). PROD has 4 such rows (`source='wizard'`, keyed) per CONTEXT, so this is not hypothetical.

### Q4 - DEBT-06: confirmed refuted at HEAD

`[VERIFIED: analytics-service/services/broker_dailies.py:614-616]`
```python
    span_idx = pd.date_range(
        nav.index.min(), nav.index.max(), freq="D"
    ).as_unit("us")
```
`:632-635` `chain_idx = span_idx` then `chain_idx = span_idx.union(flows_arg.index)` then `nav = nav.reindex(chain_idx)`; `:682` `returns = returns.reindex(span_idx)`; `:688` `nav_gap_days = int(nav.reindex(span_idx).isna().sum())`; `:703-705` `meta["series_completeness"] = ("ledger_complete" if nav_gap_days == 0 else "sampled_gapped")`. The function takes only `(usd_value, flows_by_day)`; its only caller is `job_worker.py:9622` and it passes the parsed balance history unmodified. `_sfox_rows_to_usd_value_series` raises on non-finite values (`job_worker.py:1965-1973`).

Independent run (shared venv, `python -I`, scratch script): leading flow 2026-03-01 and trailing flow 2026-03-30 around NAV 2026-03-10..2026-03-20 -> `ledger_complete`, `nav_coverage_gap_days` absent; same account minus 2026-03-15 -> `sampled_gapped`, `nav_coverage_gap_days == 1`. Output verbatim:
```
outside-span flows: ledger_complete None
interior hole: sampled_gapped 1
```
Existing tests a pinning test sits beside: `test_broker_dailies.py` `test_sfox_clean_span_stamps_ledger_complete` (`:1136`) and `test_sfox_interior_hole_stamps_sampled_gapped` (`:1154`), helper `_sfox_nav(values, days)` (`:1057`); and `test_sfox_reconstruct.py` `test_deposit_after_last_nav_day_ingests_no_orphan_raise_cr01` (`:129`), `test_pre_inception_deposit_does_not_raise_orphan_cr01` (`:167`), `test_flow_multiple_days_before_first_nav_fabricates_no_flat_days_f2` (`:186`, asserts `nav_coverage_gap_days == 0` for a leading flow but not the verdict), `test_interior_missing_nav_day_breaks_that_day_and_next_never_bridged` (`:255`), helpers `_nav` (`:53`) and `_flows` (`:59`). None asserts `series_completeness` for an out-of-span flow, so that is the actual gap the pin fills. Put the new pins in `test_broker_dailies.py` beside `:1136-1175` (that file owns the verdict assertions). PROOF-01 neuter: widen `span_idx` to the flow union (`pd.date_range(chain_idx.min(), chain_idx.max())`) so the late-start/early-end arms go RED with their name, restore by `cp` from a byte backup, `cmp`, GREEN. I did not find the premise holding, so no code fix is designed.

### Q5 - readers of `returns_series` for an archived, `computation_status='failed'` strategy (report only)

- `GET /api/strategies/[id]/returns`: `const hold = analyticsHold(analyticsRow); const analyticsRankable = hold.admitted;` and `daily_returns` is `[]` unless admitted (`src/app/api/strategies/[id]/returns/route.ts:472-495`, comment `STALE-01`). `analyticsHold.admitted` is `(isComputedAnalytics(status) && !hasUnboundDerivePrestamp(row)) || updating` (`src/lib/analytics-hold.ts:69-75`), and `isComputedAnalytics` is `status === "complete" || status === "complete_with_warnings"` (`src/lib/closed-sets.ts:821-825`). A `failed` row is withheld; the "updating" arm needs a pending/computing status.
- Owner list (`strategies/page.tsx`): archived rows stay on the list (unranked, `:1075`); `shapeRowAnalytics` blanks a failed row to `EMPTY_ANALYTICS` (`src/lib/queries.ts:1182-1234`), and `StrategyTable.isDisplayedRow` requires `isComputedAnalytics(rowChipStatus(s)) || analytics_updating` (`StrategyTable.tsx:323-325`). I did not trace the sparkline cell at `:2174-2183` past that gate.
- Factsheet resolve stage and its pdf/og/tearsheet routes go through `analyticsHold` per the route comments; I read the returns route only.
- **Unmeasured:** `getPortfolioStrategies` (`src/lib/queries.ts:2203`) selects `returns_series, daily_returns` with no visible status gate in its query; I did not trace its consumers. An archived csv strategy would not normally be a portfolio member, so I classify it low risk and out of scope. Report only.

### Q6 - test commands as CI runs them

`[VERIFIED: .github/workflows/ci.yml:4802]`
```
mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py
```
run with `defaults.run.working-directory: analytics-service` (`ci.yml:4809-4810` comment names it the mypy contract), Python 3.12 (`:4781`), installed from `requirements.txt` + `requirements-dev.txt` (`:4796`), `mypy==2.4.0` (`requirements-dev.txt:53`). pytest `[VERIFIED: ci.yml:4938]`:
```
pytest -n auto --dist loadgroup --cov=services --cov=routers --cov=main_worker --cov-report=term-missing --cov-fail-under=80
```
Local equivalents, from `analytics-service/` of the worktree using the shared venv at `/Users/helios-mammut/claude-projects/quantalyze/analytics-service/.venv/bin/`:
- quick: `pytest tests/test_analytics_runner.py -k "csv_keyless or csv_keyed or former_composite or omits_series" -p no:cacheprovider -q` -> measured `7 passed, 104 deselected in 5.68s` at HEAD (baseline).
- mypy: `mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py`.
- Never `importlib.reload` in tests; run pytest only from `analytics-service/`. The tests dir is not type-checked by CI.

### Q7 - other gates and censuses that move

Nothing greps for `_stamp_user_supplied`, `_was_composite` or the `series_completeness` stamp site outside `analytics_runner.py` itself and the docstrings/comments of three csv tests (`test_csv_analytics_runner.py:1447, :1523, :2592-2594` reference `_was_composite` by name in "Neuter ..." docstrings; keep that identifier, do not rename it). Adding a `strategy_keys` read to `analytics_runner.py` moves no census I found. Gates that scan `analytics_runner.py` and must be run, because a source edit can shift a literal they count:
- `tests/test_computed_at_stamp_census.py` (pins `analytics_runner.py` / `_mark_complete` / `payload`, `:76`); `tests/test_computation_error_provenance_census.py`; `tests/test_computing_started_at_stamp.py`; `tests/test_wealth_returns_census.py`; `tests/test_dark_path_deleted.py:187`; `tests/test_benchmark_since_census.py:76`; `tests/test_failed_status_logged.py` (every `analytics_runner.py` failure path logs at ERROR); `tests/_scan_helpers.py`.
- TS: `src/__tests__/computed-at-reader-census.test.ts`, `metrics-parity.test.ts`, `nav-marks-start-literal-pin.test.ts`, `tiny-base-literal-pin.test.ts` (they mention `analytics_runner.py`).
- `tests/test_series_completeness_migration_comment.py` and `src/lib/closed-sets.cohort-gate-parity.test.ts` are unaffected (no verdict value or status list changes).
- Process gates per `CLAUDE.md`: CHANGELOG entry by the six-step mechanism, `VERSION` and `package.json` byte-equal 4-digit strings (`src/__tests__/critical-regressions.test.ts`), `plan-anchor-verify` on the PLAN.md anchors, `scripts/check-planning-hygiene.ts` rules 6d/6e/7 on ROADMAP/STATE shape, no `.planning` change on the ship branch (ship planning guard), CHANGELOG must not quote a credential-shaped literal or write a CI-skip token. TODOS closure (V-4): delete `DEF-142.2-09` (`TODOS.md:1862-1869`) and the (a), (b), (c) bullets of `DEF-142.2-15` (inside `:1874-1895`), leave (e) and (f), name them in the CHANGELOG. Pointers to fix in the same PR: only `CHANGELOG.md:5757` mentions the ids in prose (history, leave) and `.planning/REQUIREMENTS.md:169` (`DEF-142.2-15` (e) and (f) scope row, still true).

### DEBT-02 close-time read (shape only; marker first, MCP only, no ids)

```sql
-- 1. the marker; it must name PRODUCTION
SELECT shobj_description(oid, 'pg_database') AS which_database
  FROM pg_database WHERE datname = current_database();
-- 2. the census
SELECT count(*) AS total,
       count(*) FILTER (WHERE series_completeness IS NULL) AS null_rows
  FROM strategy_analytics;
-- 3. the NULL class, described not named
SELECT s.source, (s.api_key_id IS NULL) AS keyless, s.status, sa.computation_status,
       count(*) AS n,
       count(*) FILTER (WHERE EXISTS (SELECT 1 FROM csv_daily_returns d WHERE d.strategy_id = s.id)) AS with_dailies,
       count(*) FILTER (WHERE EXISTS (SELECT 1 FROM strategy_keys k WHERE k.strategy_id = s.id)) AS with_members
  FROM strategy_analytics sa JOIN strategies s ON s.id = sa.strategy_id
 WHERE sa.series_completeness IS NULL
 GROUP BY 1,2,3,4;
```
One query per call, never chained. Expected from CONTEXT: 18 rows, `csv`, keyless, `archived`, `failed`, 0 with dailies, 0 with members. A row with `with_dailies > 0` has a runnable producer: re-produce it through its product path (a recompute enqueue), report the write, never an UPDATE. This runs after the Railway analytics deploy of the fix (deploys only after main CI is green).

## State of the Art

| Old Approach | Current Approach | When Changed | Impact |
|--------------|------------------|--------------|--------|
| keyless implies human upload | positive identity: `source='csv'` + keyless + zero members | this phase | a deleted key can no longer relabel a broker series |
| composite recognised by `data_quality_flags.composite` | recognised by `source` + membership | this phase | the marker is rebuilt/replaced by the derive prestamp, so it was not reliable |
| completion gated on `covered_digest` | `verified_at_sha` + `drift_subjects` | founder decision 2026-09-18 | the VERIFICATION frontmatter of this phase must use the new keys (see Project Constraints) |

**Deprecated/outdated:** the line numbers `:1564`/`:1500` in `DEF-142.2-15`; the claim in the `analytics_runner.py:2495-2520` comment block that the composite-to-keyless transition "self-heals" via the marker (the comment must be rewritten with the change).

## Assumptions Log

| # | Claim | Section | Risk if Wrong |
|---|-------|---------|---------------|
| A1 | A read failure of `strategy_keys` should log at ERROR, stamp nothing, and let the computation complete, rather than raise into the catch-all (which marks the run `failed` and heal-deletes the cash series) | Pattern 2, Open Questions | If the founder meant "raise", a membership blip would fail a good computation; if "log", a genuine human upload stays NULL until the next recompute (fail-closed, user-visible as a refused preview) |
| A2 | PostgREST embed of `strategy_keys` from `strategies` would resolve (not tested; not recommended) | Alternatives | Only matters if the planner picks the embed instead of the second query |
| A3 | `ERROR` log reaches Sentry in the analytics worker (the `test_failed_status_logged.py` docstring says the level is ERROR on every runner failure path, implying that is the loud channel) | Pattern 2 | If not, "fails loud" is only a log line |
| A4 | Reconcile sweep (#7) selecting a keyed strategy after key deletion is rare (needs dailies but no job and no analytics row) | Q2 | Only changes which story the test docstring tells |

## Open Questions

1. **What does "fails loud and stamps nothing" mean for a failed `strategy_keys` read?**
   - Known: CONTEXT locks "fails loud and stamps nothing, never a guess" and the repo's fail-closed stamp rule.
   - Unclear: raise (run becomes `failed`, cash series heal-deleted, job retried per classification) vs log ERROR and complete.
   - Recommendation: log at ERROR with `exc_info`, omit the verdict, complete the run, and pin all three effects in one test. Raising turns a successful computation into a failure because of an auxiliary read.
2. **Does the founder rule DEBT-06 as test-only?** CONTEXT records the question as asked 2026-12-10 and unanswered. Plan DEBT-06 as a separate plan (pin + PROOF-01 neuter) so it can be dropped or reshaped without touching DEBT-05/07.
3. **Is the contrived csv-draft-gains-members path worth a fence?** The membership leg covers the stamp. Whether `set_wizard_composite_members` should also require `source = 'wizard'` is a separate migration (V-3 applies to PROD automatically) and not in the phase scope; recommend booking, not building.

## Environment Availability

| Dependency | Required By | Available | Version | Fallback |
|------------|------------|-----------|---------|----------|
| Python venv (shared) | pytest, mypy | yes | 3.12.13 | none needed |
| pytest | all tests | yes | 9.1.1 | - |
| mypy | strict gate | yes | 2.4.0 (equals the pin) | - |
| Supabase MCP (PROD, read only) | DEBT-02 close-time read | not exercised in research | - | CLI one query per call |
| Docker / local stack | live-DB pytest modules only | not needed | - | the unit tests here are mock-based |

**Missing dependencies with no fallback:** none. The worktree has no `.venv`; use the shared venv path in Q6.

## Validation Architecture

### Test Framework
| Property | Value |
|----------|-------|
| Framework | pytest 9.1.1 (+ pytest-asyncio via `@pytest.mark.asyncio`), mock-based, no DB |
| Config file | `analytics-service/pyproject.toml` (mypy) and the pytest config in the same directory; CI flags in Q6 |
| Quick run command | `cd analytics-service && .venv/bin/pytest tests/test_analytics_runner.py -k "series_completeness or user_supplied or omits_series or keyless or keyed or composite" -p no:cacheprovider -q` (venv at the shared path) |
| Full suite command | `cd analytics-service && pytest -n auto --dist loadgroup --cov=services --cov=routers --cov=main_worker --cov-report=term-missing --cov-fail-under=80` |
| Type gate | `cd analytics-service && mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py` |

### Phase Requirements -> Test Map
| Req ID | Behavior | Test Type | Automated Command | File Exists? |
|--------|----------|-----------|-------------------|-------------|
| DEBT-05 | deleted-key `wizard` row, keyless: no verdict in any payload; keyed `fill_derived_unproven` survives (D-15) | unit | `pytest tests/test_analytics_runner.py -k deleted_key -q` | Wave 0 (new arm in existing file) |
| DEBT-05 | positive control: `source='csv'` keyless zero members -> `user_supplied` | unit | `pytest tests/test_analytics_runner.py::test_csv_keyless_run_stamps_user_supplied -q` | exists, row needs `source` |
| DEBT-07 | marker cleared + members present -> no verdict | unit | `pytest tests/test_analytics_runner.py -k composite_members -q` | Wave 0 |
| DEBT-07 | marker cleared + zero members + `source='wizard'` (cascade) -> no verdict | unit | `pytest tests/test_analytics_runner.py -k composite_cascade -q` | Wave 0 |
| DEBT-07 | `strategy_keys` read fails -> logged ERROR, no verdict, run completes | unit | `pytest tests/test_analytics_runner.py -k members_read_fails -q` | Wave 0 |
| DEBT-07 | non-identity rows never read `strategy_keys` | unit | `pytest tests/test_analytics_runner.py -k no_members_read -q` | Wave 0 |
| DEBT-06 | late-start + early-end with out-of-span flows stay `ledger_complete`, no `nav_coverage_gap_days`; interior hole stays `sampled_gapped` | unit | `pytest tests/test_broker_dailies.py -k sfox -q` | Wave 0 (new tests beside `:1136-1175`) |
| DEBT-02 | zero NULL rows or each named with its reason | manual (PROD read) | MCP marker query then census query (Code Examples) | manual-only: PROD read, justified by V-1 no-PROD-write rule |
| PROOF-01 | each arm RED on its neutered copy, restored by `cp`+`cmp`, GREEN | procedure | see Wave 0 | recorded verbatim in the plan SUMMARY |

PROOF-01 neuters to schedule: (1) restore the null-test (`not _is_broker_sourced`) -> DEBT-05 arm RED; (2) drop the `source` leg -> cascade arm RED; (3) drop the membership leg -> members arm RED; (4) widen `span_idx` to `chain_idx` in `broker_dailies.py` -> DEBT-06 late-start/early-end arms RED. Back up with `cp file file.bak` in the scratchpad, never `git checkout`/`stash` on uncommitted work; restore with `cp`, verify `cmp`.

### Sampling Rate
- **Per task commit:** the quick command above, plus `mypy` over the touched module.
- **Per wave merge:** all of `tests/test_analytics_runner.py tests/test_csv_analytics_runner.py tests/test_broker_dailies.py tests/test_sfox_reconstruct.py` plus the census modules listed in Q7.
- **Phase gate:** full pytest suite and the strict mypy command green before `/gsd-verify-work`; strict mypy before every push (founder rule).

### Wave 0 Gaps
- [ ] `tests/test_analytics_runner.py`: a member-aware table router for the stamping arms (a small helper that wraps `_csv_supabase_mock`'s `sb.table` with a `strategy_keys` branch); re-aim the three existing stamp tests as in Pitfall 1.
- [ ] `tests/test_broker_dailies.py`: late-start and early-end pinning tests.
- Framework install: none.

## Security Domain

`security_enforcement` is not set in `.planning/config.json`, so it is treated as enabled. This phase changes a provenance label; it touches no auth, session, crypto, network or user input.

### Applicable ASVS Categories

| ASVS Category | Applies | Standard Control |
|---------------|---------|-----------------|
| V2 Authentication | no | - |
| V3 Session Management | no | - |
| V4 Access Control | marginal | service-role reads only; `strategy_keys` read is by `strategy_id` and uses the worker's existing service-role client; no new grant, no RLS change |
| V5 Input Validation | no new input | the new read parameter is the job's `strategy_id`, already validated by the handler (`job_worker.py:4018`) |
| V6 Cryptography | no | - |
| V7 Error handling / logging | yes | the read-failure log must not include a row value or key id; log the exception class and `strategy_id` only |

### Known Threat Patterns

| Pattern | STRIDE | Standard Mitigation |
|---------|--------|---------------------|
| Mislabelled provenance (a broker series presented as a human upload, or vice versa) | Spoofing / Repudiation (of data origin) | positive structural identity; fail-closed gate on NULL (already in place) |
| Fail-open stamp on a read error | Tampering | stamp nothing on error; never default to "user_supplied" |
| Public repo leak of PROD ids | Information disclosure | name the 18 rows by the selecting query only; no ids, no home paths in `.planning` text |

## Project Constraints (from CLAUDE.md)

- Never read Railway variables. No PROD access is needed for research; the close-time PROD read is MCP-first, one query per call, marker query first, and any PROD write goes through a product path and is reported.
- This checkout's Supabase CLI is linked to PRODUCTION: do not `db push`/`db reset --linked`. This phase needs no migration, so V-3's PROD-auto-apply lane is not entered.
- `CLAUDE.md` Rule 8/11/3: read before write, match codebase conventions, surgical changes only; do not rename `_was_composite` or `_is_broker_sourced`.
- Strict mypy at CI's pinned version and invocation before every push; pytest only from `analytics-service/`; never `importlib.reload`; always `grep -a`.
- Tests must be able to fail: neuter, see RED, restore from a byte backup (never `git checkout/restore/stash` on uncommitted work), GREEN. Record the neuter edit, the command, the RED line and the GREEN line verbatim in the SUMMARY.
- Every ship writes a CHANGELOG entry by the six-step mechanism and bumps `VERSION` and `package.json` as byte-equal 4-digit strings (never `npm version`); never write a CI-skip token, even in denial; never quote a credential-shaped literal.
- TODOS.md holds open work only: delete the closed entries (`DEF-142.2-09`, items (a)-(c) of `DEF-142.2-15`) in the ship PR and name them in the CHANGELOG; LOW/Info survivors go to REVIEW.md only.
- Verification frontmatter: `status: passed`, `verified_at_sha`, `drift_subjects`; never `covered_digest` or `covered_files`; after any verifier run convert the pair. `TODOS.md`, `CHANGELOG.md`, `VERSION`, `package.json` never belong in `drift_subjects`.
- A ship branch must change nothing under `.planning`; bookkeeping goes to main afterwards.
- No AI authorship attribution trailers in commits (user memory; supersedes the harness reminder for this repo).
- Agent briefs quote decisions only from CONTEXT/ROADMAP; never dispatch a `gsd-*` agent by hand; run `/gsd-execute-phase N`.
- `src/` is not touched, so the `AGENTS.md` Next.js warning and `DESIGN.md` do not apply.

## Sources

### Primary (HIGH confidence)
- `analytics-service/services/analytics_runner.py` lines 1621-1644, 2114-2125, 2271, 2363-2371, 2494, 2509-2584 (opened)
- `analytics-service/services/broker_dailies.py` 505-705 (opened); `services/job_worker.py` 1159-1165, 3740-3760, 4004, 5640-5830, 9530-9630, 14205-14232, 14380-14425, 15075-15120 (opened)
- `analytics-service/tests/test_analytics_runner.py` 2971-3060, 3255-3500; `test_csv_analytics_runner.py` 32-94, 948-1018; `test_broker_dailies.py` 1057, 1125-1185; `test_sfox_reconstruct.py` 53-60, 129-310 (opened)
- `supabase/migrations/20260723172032_mt5_exchange_boundary_checks.sql`, `20260819151000_csv_finalize_fold_guard1_null_safe.sql`, `20260826130000_create_wizard_strategy_for_key.sql`, `20260710180000_wizard_composite.sql`, `20260712120000_wizard_composite_members_invalidate_analytics.sql`, `20260710120000_strategy_keys.sql`, `20260819150000_reconcile_sweep_readmit_attempt_ceiling.sql`, `20260410225610_sec005_follow_ups.sql`, `20260515114310_redact_guc_bypass_use_current_user.sql`, `20260716130500_finalize_terminal_status_param.sql`
- `src/app/api/strategies/csv-finalize/route.ts`, `admin/strategy-review/route.ts:285-287`, `admin/partner-import/route.ts:784-798`, `strategies/[id]/returns/route.ts:440-495`, `(dashboard)/strategies/[id]/edit/page.tsx:165-215`, `src/lib/wizard/draft-query.ts:120-140`, `src/lib/strategy-sources.ts`, `src/lib/analytics-hold.ts`, `src/lib/closed-sets.ts:821-825`
- `.github/workflows/ci.yml:4778-4812, 4938`; `analytics-service/requirements-dev.txt:53`
- Runtime probes this session: baseline pytest (7 passed), `mypy 2.4.0`, `pytest 9.1.1`, and the sFOX probe output quoted in Q4

### Secondary (MEDIUM confidence)
- `.planning/phases/267-.../267-CONTEXT.md` PROD figures (read-only PROD reads done by the discuss step, not re-run here)

### Tertiary (LOW confidence)
- none

## Metadata

**Confidence breakdown:**
- Standard stack: HIGH, no new packages; toolchain versions read from the venv and the pin.
- Architecture: HIGH, every call site opened.
- Pitfalls: HIGH for the mock-coupling and vacuity hazards (read the fixtures); MEDIUM for the Sentry-routing assumption A3.

**Research date:** 2026-12-10
**Valid until:** 2026-12-24, or until `analytics_runner.py`, `broker_dailies.py` or the strategy CHECK constraint changes (re-measure the cited lines first).
