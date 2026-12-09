# Phase 268: ALLOCBOOK — an allocator's book is composed from honest inputs, and its stored history never shows a double count as measured - Research

**Researched:** 2026-12-07
**Domain:** allocator book composition (Python compose job), `allocator_holdings` history readers (TS), a holdings-writer cleanup. No new library, no migration expected.
**Confidence:** HIGH for the code facts (every discrete value below was read this session and quoted); MEDIUM for the DEBT-01 cutoff (the Railway deploy instant is unmeasured) and for one residual reader class (latest-per-key, Open Question 1).

<user_constraints>
## User Constraints (from CONTEXT.md)

### Locked Decisions

**DEBT-01 path (founder ruling 2026-12-07, "Withhold (Recommended)")**
- Keep every stored `allocator_holdings` row as it is. No PROD write, no correction, no deletion. — **Reversibility:** one-way — a rewrite of stored PROD rows cannot be undone from the product, and the stored payload carries no `cashBal` to correct from, so any correction would be an estimate.
- Readers stop presenting the pre-fix OKX cash rows as measured: they are left out of the venue weights and marked as a named gap until they age out of the reader's window. — **Reversibility:** costly — a user-facing chart contract (the Allocation-over-time series and its gap kinds).
- A test proves that no reader shows those rows as a measured level.
- The audit half records the measured zero: PROD holds 0 `match.decision_record` audit rows from OKX-holding allocators (5 rows total), so no scenario-commit audit size carries the double count. Recorded, no code change for it.

**Measured inputs (PROD, read-only, marker named PRODUCTION before each read, 2026-12-07)**
- `allocator_holdings` OKX spot cash rows (USDT/USDC/USD) with `asof <= 2026-10-28`: 301 rows, 4 allocators, 4 keys, 2026-05-10..2026-10-28. 199 have a same-day OKX derivative row on the same key (the rows actually doubled). 4 rows are dated 2026-10-28, the fix's merge day, so the cutoff must be decided by the row's write instant, not by `asof` alone, or must take the whole fix day as pre-fix.
- Those rows' `raw_payload` keys are `asset`, `mark_price`, `total` only (no `cashBal`).
- `pg_indexes` on `allocator_holdings`: the five-column UNIQUE index (allocator_id, venue, symbol, asof, api_key_id) is present, no four-column unique index. DEBT-13's trigger is met.

**Readers known at discuss time (the research step re-measures the census)**
- `getAllocationSeries` (`src/lib/portfolio-exposure.ts`) keeps cash in venue weights over a 730-day window: it shows the inflated OKX weight. This is the reader DEBT-01 changes.
- `getNetExposureSeries` already excludes cash (ROUTE-08): unaffected, but the test should pin that.
- Other history readers to check: `analytics-service/routers/match.py` (spot holding return series from daily marks), `analytics-service/services/equity_reconstruction.py`, `src/app/(dashboard)/compare/lib/holding-compare-adapter.ts`, the GDPR / audit-log exports.

**Decided autonomously** (discuss-phase agent decisions, not founder rulings; the planner may revise with evidence, see Open Questions 2 and 4)
- [DEBT-08] Q: 'How is an empty-but-present writer basis treated?' → Selected: 'As absent for basis purposes: a stitched account any of whose members stores an empty basis counts as absent, so an all-empty account raises the existing writer_basis_absent_stitched; a non-stitched key on a basis venue with an empty basis raises a named non-blocking flag and a counts-only log instead of a silent legacy roll' — internal compose-job behaviour plus one new payload flag token; the flag is not rendered by name in src/, so undoing it is local.
- [DEBT-08] Q: 'Does read_writer_basis itself change shape?' → Selected: 'Planner's call between returning a distinct empty marker and leaving the reader and teaching the caller; the test must fail first on today's code' — a pure function with three call sites.
- [DEBT-09] Q: 'Split or refuse departed and stitch-source keys with holes?' → Selected: 'Departed BTC keys are split at their holes exactly like counted keys (they are composed from flows_by_key like counted keys). A stitch-source BTC key that carries interior holes refuses the book with key_inputs_mismatch, because splitting a joined stitched series is far more invasive' — compose-job internals, no schema.
- [DEBT-13] Q: 'Order of the fallback removal?' → Selected: 'Remove the constant, the 42P10 branch and test_persist_holdings_conflict_target.py in one change with the rollback header edit' — the trigger was measured on PROD today.

### Claude's Discretion
- How the withheld rows appear in the Allocation-over-time series (a named gap kind on those days, or dropping only the OKX cash contribution and naming it), as long as no withheld row enters a weight and the gap is named. Copy, if any, follows DESIGN.md.

### Deferred Ideas (OUT OF SCOPE)
None — discussion stayed within phase scope
</user_constraints>

<phase_requirements>
## Phase Requirements

| ID | Description | Research Support |
|----|-------------|------------------|
| DEBT-01 | No reader presents a double-counted OKX level from stored `allocator_holdings` history, or from scenario-commit audit sizes, as a measured level. Founder ruling: withhold. A test proves no reader shows it. | Reader census (table below): exactly one reader presents past cash levels (`getAllocationSeries`); one residual class (latest-per-key readers of a stalled key) needs a measurement. Cutoff recommendation, gap shape, widget empty-state trap, test list. |
| DEBT-08 | `read_writer_basis` tells empty-but-present from absent; an all-empty stitched account raises `writer_basis_absent_stitched`; neither falls back quietly. Test fails first on today's code. | Probe-verified on HEAD: the all-empty stitched case raises no flag today; a 3-site normalization turns it green and breaks none of 292 existing tests. Partial-empty shape behaves differently today (blocking), see Open Question 2. |
| DEBT-09 | The compose job splits departed and stitch-source BTC keys at interior unpriced days like counted keys, or refuses them as `key_inputs_mismatch`. Test fails first. | Probe-verified on HEAD: a departed key with a hole is carried through it today; a 3-line read in the departed branch makes it identical to the counted key. Stitch-source refusal shape and the frozen-row permanent-block precedent (SFH-229-01) documented. |
| DEBT-13 | `persist_allocator_holdings` loses `HOLDINGS_CONFLICT_TARGET_PRE_D10`, its 42P10 retry and their tests; the down-migration header says the writer is rolled back first. | Full pointer census: writer, tests, stale docstrings, the applied migration's frozen comment (do NOT edit), the down-file header, the TEST/baseline five-column index. Down/-only edit is a tolerated push verdict. |
</phase_requirements>

## Project Constraints (from CLAUDE.md)

Directives that bind this phase (copied in substance; quotes are short):
- **Database marker first.** Any PROD read runs the `shobj_description` marker query first, as its own call, every time. This phase needs NO PROD write. CONTEXT already holds the 2026-12-07 readings; a re-read at execute time is authorized (founder 2026-10-03) and must be counts-only.
- **Never put PROD ids, emails, home paths, account numbers or credential-shaped literals in tracked text.** Applies to RESEARCH, PLAN, SUMMARY, CHANGELOG, the runbook note.
- **CHANGELOG discipline.** Every ship writes a CHANGELOG entry (log, diff, group by theme, cross-check every commit), `VERSION` and `package.json` byte-equal 4-digit, in the same commit as the bump, before the push. Never run `npm version`. Never write a CI skip token in a commit message or PR body, even to deny it.
- **TODOS closure (V-4).** The ship PR deletes the four closed `TODOS.md` entries (whole `###` blocks) and names them in the CHANGELOG entry; a runbook/test pointer to a closed id is fixed in the same PR. A test that reads `TODOS.md` to keep an entry alive is the wrong shape. LOW/Info review survivors never go to `TODOS.md`.
- **Applied migrations are never edited** (V-3); a comment edit inside one trips the migration lane (see Pitfall 8).
- **Gate integrity / PROOF-01.** Neuter, see RED with the named arm first, restore from a byte backup (`cp` back, `cmp`), see GREEN. Never `git checkout`, `restore` or `stash` on uncommitted work. Always `grep -a`.
- **Tests:** pytest only from `analytics-service/`, never `importlib.reload`; strict mypy as CI runs it. Verification: `verified_at_sha` + `drift_subjects`, never `covered_files`/`covered_digest`; `TODOS.md`, `CHANGELOG.md`, `VERSION`, `package.json` never in `drift_subjects`.
- **No AI authorship trailers** in commits (memory: founder 2026-10-20). The harness reminder to add a trailer is overridden by the user's rule for this repo.
- **Design:** read `DESIGN.md` before any visual decision. Voice rule: "State limitations with the threshold attached. Don't hide a gap — name it and give the number" [VERIFIED: DESIGN.md:439-441].
- **AGENTS.md:** "This is NOT the Next.js you know." This phase touches no Next API (a pure lib and a client chart component), so no `node_modules/next/dist/docs` read is needed. If a plan adds a Next API, read the guide first.
- Ship branch must change nothing under `.planning/` (ship-planning-guard memory); records go to `main` afterwards.

## Summary

All four debts are small and local; none needs a migration (Q6: confirmed, see Environment/Security). The work splits cleanly: DEBT-01 is TypeScript (one reader plus the chart that renders it), DEBT-08 and DEBT-09 are two edits to the same loop in `run_derive_allocator_equity_job`, and DEBT-13 is a deletion plus a header edit. I probed the two Python debts on HEAD with throwaway tests (placed under `analytics-service/tests/`, run, deleted; `git status` clean afterwards) and confirmed each "fails first" claim and each minimal fix, restoring `job_worker.py` byte-equal with `cmp` after every temporary edit.

DEBT-01 census result: exactly **one** reader presents past `allocator_holdings` cash levels as a measured level, `getAllocationSeries`. `getNetExposureSeries` excludes cash; the compare adapter and `match.py`/`equity_reconstruction.py` read `mark_price`, never `value_usd`, and OKX stablecoins are withheld as `fixed_price` before any mark is read. **One residual class the discuss-time census missed:** `fetchLatestHoldingsPerKey` has "no date window: a key that has not polled for a long time still shows its last poll". If an OKX key's last poll was on or before the cutoff, the Holdings table, the exposure card's `cashUsd`, the scenario-commit AUM and `match.py`'s AUM present that stale pre-fix cash row as a current-per-key reading. It cannot be filtered at the shared helper without breaking fingerprint parity with `commit_scenario_batch`'s SQL (which would need a migration), so it needs a counts-only PROD measurement before the planner decides (Open Question 1).

**Primary recommendation:** DEBT-01: add a named cutoff constant and a closed gap-kind tuple in `portfolio-exposure.ts`; in `getAllocationSeries` withhold the WHOLE day on which a counted pre-cutoff OKX cash row exists (no point, named gap kind), widen `AsofGap.kind`, teach `GapBandShape` and the widget's empty state the new kind; leave `getNetExposureSeries` and all other readers unchanged and pin that. DEBT-08: stop registering an empty-day-P&L basis in `writer_basis_raw` at the three read sites (three one-line conditions), count it, raise the existing stitched flag for all-empty accounts and one new benign flag plus counts-only log for a non-stitched empty basis. DEBT-09: read `read_native_key_inputs` in the departed branch (three lines) and refuse a joined stitch source with an interior hole as `key_inputs_mismatch`. DEBT-13: delete the constant, branch, `APIError` import and the three fallback tests, keep the four non-fallback tests, add one "42P10 now propagates after one call" test, edit the down-file header.

## Architectural Responsibility Map

| Capability | Primary Tier | Secondary Tier | Rationale |
|------------|-------------|----------------|-----------|
| Withhold pre-fix OKX cash days from the allocation series | API / Backend (RSC read layer `src/lib/portfolio-exposure.ts`, owner-RLS user client) | Browser / Client (chart band + empty state) | The decision "this day is not a measured level" belongs where rows are read and weights formed; the client only renders the named gap it is handed. |
| Named gap kind contract (`AsofGap.kind`) | API / Backend (type + constant in the read layer) | Browser / Client (`chart-gaps.tsx`, `AllocationOverTime.tsx`) | The series is the contract; the widget must not infer withheld-ness from dates. |
| Writer-basis empty vs absent; stitch-source hole refusal; departed-key hole split | API / Backend (analytics worker `job_worker.py`, `allocator_equity_compose.py`) | Database / Storage (stored `key_inputs` rows are read-only inputs) | Compose-time judgement over stored inputs; no schema, no decrypt, no exchange call. |
| Holdings upsert conflict target | API / Backend (`allocator_positions.py`) | Database / Storage (five-column unique index, already applied) | The writer's constant is the code half of one fact whose database half is applied on PROD and in the baseline. |
| Down-migration header | Database / Storage (manual rollback file, off the auto-apply path) | — | Operator-facing text; no runtime effect. |

## Standard Stack

No new packages, no new tools. Everything below already exists in-repo.

### Core
| Library / module | Version | Purpose | Why standard |
|---------|---------|---------|--------------|
| `src/lib/portfolio-exposure.ts` (`getAllocationSeries`, `computeCoverageGaps`) | in-repo | The one reader to change | Existing owner-RLS, paginated, 730-day series with F-2 coverage gaps |
| `isCashHolding` / `CASH_SYMBOLS` (`src/lib/closed-sets.ts:1209-1224`) | in-repo | Shared cash predicate | Mirrors the Python `STABLECOINS` literal; pinned by `closed-sets.cash-symbols.test.ts` |
| `hole_segment_ends`, `read_native_key_inputs` (`allocator_equity_compose.py`) | in-repo | One definition of "interior hole" and of the native-input read | Used by the writer and the compose so they cannot disagree |
| vitest `5.0.5` (run via `node_modules/.bin/vitest`) | 5.0.5 [VERIFIED: run output "RUN v5.0.5"] | TS tests | Repo standard |
| pytest `<9.2` + pytest-asyncio (`asyncio_mode = auto`) | pytest<9.2 [VERIFIED: requirements-dev.txt:43] | Python tests | Repo standard; xdist pin note in `requirements-dev.txt` |
| mypy `==2.4.0` in CI [VERIFIED: requirements-dev.txt:53] | CI 2.4.0; local 2.0.0 | Strict type gate | CI command: `mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py`, run from `analytics-service/` [VERIFIED: ci.yml:4745] |

### Alternatives Considered
| Instead of | Could Use | Tradeoff |
|------------|-----------|----------|
| `asof <= "2026-10-28"` cutoff | `updated_at < <deploy instant>` | Exact for the 4 fix-day rows, but the deploy instant is unmeasured and the rule needs a timestamp constant plus a parse in the reader. `updated_at` IS the last write instant (no migration UPDATEs `allocator_holdings` rows [VERIFIED: grep of migrations, the only UPDATE hits are trigger definitions], and the BEFORE UPDATE trigger sets `updated_at := now()` [VERIFIED: 20260420073003_allocator_holdings.sql:158-174]); a later same-day poll legitimately moves it. Not worth it for at most 4 rows. |
| Withhold the whole day | Drop only the OKX cash rows from the day and name it | The partial form leaves OKX's weight = derivative notional only (understated) and every other venue's weight overstated, with real-looking points. Allowed by CONTEXT but it still shows a not-measured weight as a point. Reject. |
| Widen `AsofGap.kind` | A second array `withheld` beside `gaps` | A second array needs a second band layer and touches the series return type; widening reuses the one band layer. Recommend widening. |

**Installation:** none.
**Version verification:** not applicable (no package installed). `[VERIFIED: pytest run]` the Python suite runs locally with system `python3` (3.14.3); `[VERIFIED: vitest run]` vitest runs against this worktree through the main checkout's `node_modules` (resolution walks up from the nested worktree).

## Package Legitimacy Audit

No external package is installed, added or upgraded by this phase. The audit table is therefore empty by design.

| Package | Registry | Age | Downloads | Source Repo | Verdict | Disposition |
|---------|----------|-----|-----------|-------------|---------|-------------|
| (none) | — | — | — | — | — | — |

**Packages removed due to [SLOP] verdict:** none
**Packages flagged as suspicious [SUS]:** none. The two banned packages in the user's CLAUDE.md are not involved.

## Architecture Patterns

### System Architecture Diagram

```
 allocator_holdings (owner RLS, 5-col unique index; stored rows NEVER rewritten, founder ruling)
        |
        |  user-client paged read, .eq(allocator_id), .gte(asof, today-730d)
        v
 fetchHoldings --> oneKeyPerAccountDay per asof (D-11: an account counts once per day/type)
        |                         |
        |                         +--> getNetExposureSeries: skips isCashHolding rows  --> NetExposureChart
        |                              (UNCHANGED; pin with an okx pre-fix arm)
        v
 getAllocationSeries
   1. withheldDays = { asof : a counted row has venue okx && isCashHolding && asof <= CUTOFF }   <-- NEW
   2. weights formed only from rows on days NOT in withheldDays (D-P3 gross denominators)
   3. plain coverage gaps  = computeCoverageGaps(domain, covered = points U withheldDays)         <-- kind "gap"
      withheld gap spans   = contiguous runs of withheldDays                                      <-- NEW kind
      gaps = both, sorted by start
        |
        v   serializable { points, gaps } through page.tsx -> AllocationsTabs -> HoldingsTabPanel
 AllocationOverTime (client)
   toGapBands(gaps) carries kind --> GapBandShape: hatched band, kind-specific <title> and label
   points.length === 0 branch: only plain "gap" kinds may use the "~0 notional" copy           <-- trap

 Other readers of past/other rows: classified, not changed (census table).

 -------------------------------------------------------------------------------------------
 derive_allocator_equity (compose job), per key_inputs row:
   counted key   : read_native_key_inputs -> unpriced_days_by_key / segment_terminals_by_key / unpriced_close_day_by_key
   departed key  : (today: skipped)  --> NEW: unpriced_days_by_key + segment_terminals_by_key only
   stitch source : (today: skipped)  --> NEW: interior hole (hole_segment_ends) => stitch_source_hole_keys
        |                                                                         => KEY_INPUTS_MISMATCH (blocking)
        v
   compose_allocator_equity: segment loop over anchored_keys (departed keys are in it) -> per-key replay

   read_writer_basis x3 sites: basis is None -> absent;  basis present but day P&L empty -> EMPTY (NEW)
        EMPTY is NOT registered in writer_basis_raw / source_writer_basis
        stitched: members_with_basis < members -> existing writer_basis_absent_stitched (+ partial token)
        non-stitched basis-venue key: NEW benign flag + counts-only log
```

### Recommended Project Structure

Edits only; no new directories.
```
src/lib/portfolio-exposure.ts                      # constant, closed gap-kind tuple, withhold in getAllocationSeries
src/lib/portfolio-exposure.test.ts                 # new arms
src/app/(dashboard)/allocations/widgets/lib/chart-gaps.tsx (+ .test.tsx)     # GapBand.kind, GapBandShape per-kind title/label
src/app/(dashboard)/allocations/widgets/allocation/AllocationOverTime.tsx (+ .test.tsx)  # empty-state trap
analytics-service/services/job_worker.py           # DEBT-08, DEBT-09 (same loop), nothing else
analytics-service/services/allocator_positions.py  # DEBT-13
analytics-service/tests/test_allocator_equity_writer_basis.py   # DEBT-08 arms (beside the SFH-02 arms)
analytics-service/tests/test_allocator_equity_departed.py or test_derive_allocator_equity_job.py  # DEBT-09 arms
analytics-service/tests/test_persist_holdings_conflict_target.py                # DEBT-13 trim
supabase/migrations/down/20261011120000-rollback.sql                            # header text only
docs/runbooks/marksource-okx-history-correction.md                              # dated CORRECTED note (V-4)
TODOS.md, CHANGELOG.md, VERSION, package.json                                   # ship PR only
```

### DEBT-01 reader census at HEAD (answers Q1)

Method: grepped every `from("allocator_holdings")` / `table("allocator_holdings")` in `src/` and `analytics-service/`, then read each call site.

| Reader (file:symbol) | What it reads | Presents a PAST level? | Reads pre-fix OKX cash? | Verdict |
|---|---|---|---|---|
| `src/lib/portfolio-exposure.ts` `getAllocationSeries` (reads `value_usd`, every asof in 730 d) | all rows, cash INCLUDED by design ("Cash stays in the venue weights (198 decision, ROUTE-08)") | **Yes**, per-venue weights and tooltip USD per day | **Yes** | **CHANGE** |
| `getNetExposureSeries` same file | all rows, `if (!isCashHolding(r))` before adding net/gross [VERIFIED: portfolio-exposure.ts:378-381] | Yes (non-cash) | Reads them, adds nothing for cash | Unchanged; pin with a test. Derivative rows are not double counted (the double count was in the spot USDT row's `eq`). |
| `src/app/(dashboard)/compare/lib/holding-compare-adapter.ts` `fetchHoldingCompareItem` | `asof, mark_price, updated_at, api_key_id, side` (no `value_usd`) | Marks, not levels; OKX USDT/USDC/USD spot is withheld `fixed_price` before any mark is read (`holdingWithheldReason`, `FIXED_MARK_SET.stablecoinSymbols`) | Reads the rows, shows nothing from them | None. Existing: `holding-compare-adapter.test.ts` |
| `analytics-service/routers/match.py` history read (~l.1022) | `asof, venue, symbol, holding_type, side, mark_price, updated_at, api_key_id` | Marks only | n/a | None |
| `match.py` per-key latest day (~l.846-858) | `value_usd`, latest `asof` per key | Latest per key, not past | Only if a key's latest day is pre-fix (OQ-1) | See Open Question 1 |
| `analytics-service/services/equity_reconstruction.py` `_read_newest_priced` | newest `mark_price > 0` spot row of one non-stable symbol | A price, not a level | n/a | None |
| `analytics-service/services/job_worker.py` `_resolve_unit_switch` `_read_holdings` (~l.7209) | `symbol, value_usd, mark_price, raw_payload, asof, holding_type, updated_at`, ALL asofs of one OKX key | **Consumes** past spot `value_usd` (incl. USDT) to compute coin shares for the switch decision; presents nothing | Yes (as a share denominator) | Out of DEBT-01 scope (consumer of a ratio, feeds the 256/261/264 switched-key derive). Record as a named non-change in the SUMMARY. Residual noted in Assumptions A4. |
| `fetchLatestHoldingsPerKey` (`src/lib/latest-holdings-per-key.ts`) -> Holdings table, exposure card (`cashUsd`), `getMyAllocationDashboard`, scenario-commit server AUM | each key's latest `asof` rows; "There is no date window: a key that has not polled for a long time still shows its last poll, never flat." | Latest per key | **Yes if a key stopped polling on or before the cutoff** | **Open Question 1** |
| `src/app/api/match/decisions/holding/route.ts`, `src/lib/notes/ownership.ts`, `src/app/(dashboard)/profile/page.tsx`, `AllocatorExchangeManager.tsx`, `analytics-service/routers/cron.py:971` | `select("id")` / head counts / existence | No | n/a | None (existence or count, no value) |
| GDPR export (`gdpr-export-manifest.ts:635`, `{ kind: "direct", table: "allocator_holdings", user_column: "allocator_id" }`) | verbatim stored rows (Art. 15 access) | A record of what is stored, not a presented level | Yes, verbatim | Leave unchanged; withholding stored data from an access export would be wrong. State this in the SUMMARY. |
| Audit-log CSV export (`/api/me/audit-log/export`, `audit-log-csv.ts`) | `audit_log` rows (`created_at, action, entity_type, entity_id, metadata`) | n/a (no holdings read) | n/a | None. Scenario-commit audit sizes: measured zero (CONTEXT). |
| SQL: `commit_scenario_batch` fingerprint migrations | current contributing rows per key | latest per key | edge as above | Needs a migration to change; out of scope |

Writer side (`persist_allocator_holdings`) and `scripts/`/`docs/` SQL census files are not readers a user sees.

### Pattern 1: Whole-day withhold with a named, closed gap kind (DEBT-01)

**What:** `getAllocationSeries` builds a `withheldDays` set from the counted rows, forms weights only from other days, and emits two gap flavours. The kind is a member of a closed tuple so a typo cannot ship.
**When to use:** only for rows the founder ruling names: `venue` okx (case-insensitive, like `holdingWithheldReason`), `isCashHolding(row)`, `asof <= OKX_CASH_DOUBLE_COUNT_LAST_DAY`.

```typescript
// Sketch only. Values in the predicate are quoted from the sources read this session:
// CASH_SYMBOLS = USDT, USDC, DAI, BUSD, TUSD, FDUSD, USD  (closed-sets.ts:1209-1217)
// persisted venue is the exchange name: `"venue": exchange_name` (allocator_positions.py:820),
// matched case-insensitively as holdingWithheldReason does (venue.toLowerCase()).
export const OKX_CASH_DOUBLE_COUNT_LAST_DAY = "2026-10-28"; // whole merge day of #1141 is pre-fix
export const ASOF_GAP_KINDS = ["gap", "withheld_okx_cash_open_profit"] as const;
export type AsofGapKind = (typeof ASOF_GAP_KINDS)[number];
export interface AsofGap { start: string; end: string; kind: AsofGapKind; days: number }

function isPreFixOkxCash(r: HoldingRow): boolean {
  return r.venue.toLowerCase() === "okx" && isCashHolding(r) && r.asof <= OKX_CASH_DOUBLE_COUNT_LAST_DAY;
}
```
`asof` is a plain `YYYY-MM-DD` so the string comparison is date-correct (the file already treats it as such: `utcMs` splits on `-`).

### Pattern 2: Normalize at the read site, count, flag (DEBT-08)
**What:** `read_writer_basis` keeps its signature (its tests pin `None` for absent rows and the exact pair for present ones: `test_an_older_row_reads_as_none`, `test_the_payload_keeps_every_nav_day...`). The three call sites stop registering a basis whose day P&L is empty, and count it. Empty day P&L is already "no basis" by three existing rules: the job's `not _pnl_by_day_map` skip, `_no_capital_ledger_level`'s docstring ("for an empty day P&L (the job's own rule treats it as no basis...)"), and `replay_key_equity`'s legacy path (`test_an_empty_writer_day_pnl_is_the_legacy_replay_without_a_flag`). The change makes the three agree where they are counted.

### Pattern 3: Same read for departed keys; refuse a joined stitch source with a hole (DEBT-09)
Counted-key branch reads `read_native_key_inputs` (job_worker.py ~20391). The departed branch (~20291-20323) and the stitch-source branch (~20332-20355) `continue` before it. `compose_allocator_equity` iterates `anchored_keys` (every key with an anchor and returns, departed keys included) and only needs `unpriced_days_by_key[k]` and `segment_terminals_by_key[k]` to split (allocator_equity_compose.py:749-839); it never asks whether a key is departed. So the departed fix is job-side input plumbing only.

### Anti-Patterns to Avoid
- **Dropping only the OKX cash rows from a day and still emitting a point** (see Alternatives).
- **Filtering `fetchLatestHoldingsPerKey` in TS alone:** its result must equal the row set `commit_scenario_batch`'s `contributing` CTE recomputes (documented in `latest-holdings-per-key.ts`); a TS-only filter breaks the Scenario fingerprint.
- **Adding a DegradeReason for DEBT-08/09:** `KEY_INPUTS_MISMATCH` is already a member of the blocking set (`_BLOCKING_REASONS`, allocator_equity_derive.py:182-196) and `writer_basis_*` tokens are free-form benign flags; no closed-set or TS-mirror change is needed.
- **Reusing `withheld_by_key` for the stitch-source hole refusal:** that map is a writer-basis-withheld histogram keyed on the closed `WRITER_BASIS_WITHHELD_TOKENS`; a new dedicated set keeps the counts-only log honest.
- **Editing the applied migration's comment** to correct its stale fallback sentence (Pitfall 8).

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| Cash predicate | A new symbol list | `isCashHolding` (`closed-sets.ts:1222`) | Pinned against the Python `STABLECOINS` by a parity test |
| Interior-hole definition | A second hole finder in the job | `hole_segment_ends` (compose) | "ONE definition, used by the writer ... and by the compose" (its docstring) |
| Gap spans over a date domain | A new run-length loop | `computeCoverageGaps(domainStart, domainEnd, covered)` with `covered = points U withheldDays` for plain gaps; derive withheld spans from the sorted withheld set | Existing UTC-pure arithmetic and boundary handling (F-2) |
| Gap rendering | A second chart overlay | `renderGapAreas` / `GapBandShape` with a `kind` field on `GapBand` | One hatch pattern, one x-domain rule |
| Departed/stitch hole math | A new split in the job | the compose's existing segment loop | Already proven for counted keys (`test_compose_leaves_a_btc_key_out_of_an_interior_unpriced_stretch`) |
| Migration-pin of the writer constant | A new test | Keep `test_the_writers_conflict_target_is_the_migrations_unique_index` | It still binds the surviving constant to the index |

**Key insight:** every piece needed already exists; the defects are call sites that skip it (departed, stitch source, empty basis) or a reader that predates the ruling (allocation series). Custom replacements would re-open settled edge cases.

## Common Pitfalls

### Pitfall 1: The "~0 notional" empty-state copy lies for withheld days
**What goes wrong:** `AllocationOverTime` renders "No non-zero-gross days in this window. Positions carried ~0 notional across the covered days" whenever `points.length === 0 && gaps.length > 0` [VERIFIED: AllocationOverTime.tsx:129-145]. An allocator whose only rows are pre-fix OKX cash days (a departed key's whole history) now has no points and only withheld gaps.
**How to avoid:** branch on kind: the ~0 copy only when every gap is the plain `"gap"` kind; otherwise a withheld-specific sentence naming the cutoff and the count of days (DESIGN.md voice: declarative, number attached).
**Warning signs:** a test with only withheld gaps that still sees "~0 notional".

### Pitfall 2: `<title>` and the "{days}d — no data" label say "no data" for withheld days
`GapBandShape` hard-codes `No data ${start} → ${end} (${days} days)` and `{days}d — no data` [VERIFIED: chart-gaps.tsx GapBandShape]. Withheld days HAVE data, they are not trusted. Carry `kind` on `GapBand` and branch the title and label. The existing tests pin the plain copy "EXACT factsheet copy" and must stay green for `kind: "gap"`.

### Pitfall 3: A day with a pre-fix OKX cash row but weights from other venues still shown
If only the cash row is removed, the other venues' weights are renormalized without OKX cash and the day still renders as a point. Withhold the whole day.

### Pitfall 4: Withholding before `oneKeyPerAccountDay` vs after
`fetchHoldings` already returns only the counted rows. Evaluate the withhold on those counted rows (after the D-11 account rule), so an account read by two keys is judged once per day. Applying it before changes which key "wins" a day and is not needed.

### Pitfall 5: Copy and census gates for the new string
A new user-visible string must pass `src/__tests__/copy-census.test.ts` (rules A retired words, B registered terms through `Term`, C dates through one helper) and any widget census row in `display-sign-single-source.test.ts` (it has a row for `AllocationOverTime.tsx`: "Allocation shares in [0, 1]"). Run both after the copy edit; do not add a census exception to get green.

### Pitfall 6: Departed-key malformed native field fails the whole job as corrupt input
The loop sits inside `try ... except (ValueError, TypeError, KeyError): return await _permanent_corrupt_input(exc)` (job_worker.py ~20488). The counted branch wraps `read_native_key_inputs` in its own try so a malformed native field leaves ONE key out by name; the departed and stitch-source branches have no such wrapper. `read_writer_basis(departed_payload)` already follows "raise -> permanent corrupt input" on the same branches, so the least-code, loud choice is to let `read_native_key_inputs` raise there too. State the choice in the plan and add a malformed-field arm (pattern: `test_a_malformed_stored_basis_disposes_the_compose_job_as_a_corrupt_input`).

### Pitfall 7: A frozen stitch-source row can block a book permanently (SFH-229-01 precedent)
Review 229 R1 SFH recorded that blocking on rows nothing re-derives (a departed key, a stitch source) turns a transient condition into a permanently blocked book with no allocator-side action ("the only exit is deleting the key"; MEDIUM, user-facing). The locked DEBT-09 decision refuses a stitch source with holes. Mitigations that stay inside the decision: (a) refuse only when the source's account is actually joined (`kept_id in stitched_kept`, evaluated after the stitch loop), since a truncated, un-joined account's source is not a summed input; (b) define "carries holes" with `hole_segment_ends(source events, source unpriced_days)`, so a hole before the first or after the last event does not refuse; (c) name the exit and the cause in the counts-only log. Surface the residual (no allocator-side remedy except deleting the key) in the SUMMARY.

### Pitfall 8: The applied migration's stale fallback sentence cannot be edited
`supabase/migrations/20261011120000_allocator_holdings_per_key_unique.sql` lines 69-82 describe the fallback ("or leave plan 08's fallback in place, which does exactly that on 42P10"). It is applied. V-3: never edit an applied migration. Worse, a comment edit trips the lane: TEST ledger rows are `SEEDED`/prose and the push step classifies a changed applied version as `seeded` and REFUSES [VERIFIED: supabase-migrate.yml comment block at l.968-978]. The correction lives in the down-file header (the requirement) and the CHANGELOG. A **down/-only** edit is a tolerated push verdict (`no-version-changed`, pinned by `supabase-migrate-test-first.test.ts` "a down/-only push is tolerated as exactly no-version-changed").

### Pitfall 9: Two compose edits in one loop collide
DEBT-08 (three `if _x_basis is not None` sites) and DEBT-09 (the same departed and stitch-source branches) edit adjacent lines of one loop in a 20k-line file. Per the one-executor-per-plan rule they must not be same-wave parallel plans on separate worktrees without a merge plan. Order DEBT-09 after DEBT-08, or one plan.

### Pitfall 10: Stale prose after the DEBT-13 deletion
`test_allocator_positions_non_ccxt.py:2105` ("the writer still retries on that old target on 42P10"), `:2162` and `test_allocator_positions.py:175` carry comments about the fallback; the runbook `marksource-okx-history-correction.md:1163` cites the closed DEBT-01 id (V-4). A pinned section of that runbook (`## What this cannot reach`) is read by `marksource-okx-census-sql.test.ts` ("must name only the dropped-audit residual ..." and `!cannot.includes("unmeasurable")`): append a dated CORRECTED note, do not reword the pinned phrase, and run that test.

## DEBT-08 detail (answers Q2)

**Facts (read this session):**
- `read_writer_basis` returns `None` only when `composed_flows` AND `composed_day_pnl` are both absent or null; one without the other raises `ValueError`; two empty lists return `({}, {})`, i.e. "empty-but-present" is already distinguishable at the reader, and the call sites throw the distinction away [VERIFIED: allocator_equity_derive.py:2085-2104]. A half-present basis is therefore already loud (corrupt input), not quiet.
- `WRITER_BASIS_VENUES: Final[frozenset[str]] = frozenset({"deribit", "mt5"})` [VERIFIED: job_worker.py:482]. Only these venues' stitched accounts count into `absent_stitched_accounts` (`writer_basis_venue_ids`, ~20568).
- Three call sites, all `if _basis is not None: <registry>[k] = _basis`: departed (~20310), stitch source (~20346), counted (~20372). Empty pairs are then dropped later by `if _k in stitched_kept or not _pnl_by_day_map: continue` (~20649) and `if _joined[1]:` (~20659).
- `writer_basis_absent_stitched` / `writer_basis_partial_stitched` go in `benign_flag_tokens` (~21126-21127); counts `writer_basis_missing_members`, `writer_basis_stitched_members` in `payload["inputs"]` (~21304). Flags are free strings merged by the compose (`for token in benign_flag_tokens or (): ... flag_tokens.add(token)`, compose.py ~1172). No Python closed set and no `src/` reader names a `writer_basis_*` token [VERIFIED: grep]. No closed-set test needs updating for a new benign flag.

**Probe on HEAD (throwaway test using `_member_rows`/`_compose_job` from `test_allocator_equity_writer_basis.py`, empty lists written into the members' payloads):**
- all three stitched members empty: flags `['duplicate_shared_account_counted_once','shared_account_history_stitched','sole_key']`, NO `writer_basis_absent_stitched`, degrade `['inception_unreconciled']`. RED for the DEBT-08 criterion. [VERIFIED: probe run]
- one member (key-A) empty: flags include `writer_basis_mismatch`, degrade `['inception_unreconciled','key_inputs_mismatch']` (BLOCKING). The joined basis has calendar holes and the compose refuses it. [VERIFIED: probe run]

**Minimal fix verified:** at the three sites change to `if _x_basis is not None and _x_basis[1]:` (and count the empties). With only that, the all-empty probe raises `writer_basis_absent_stitched` with `writer_basis_missing_members == 3`; the one-empty probe raises absent plus `writer_basis_partial_stitched` (count 1), degrade `['inception_unreconciled']` only. `test_allocator_equity_writer_basis.py`, `test_allocator_equity_no_capital_exit.py`, `test_allocator_equity_departed.py`: **292 passed** with the patch; file restored byte-equal (`cmp`) and `git status` clean. [VERIFIED: runs]

**Remaining work for the planner (not verified):**
1. Non-stitched empty basis on a basis venue: collect empties in the loop (departed + counted), then after the stitch loop keep those with `k not in stitched_kept and k in writer_basis_venue_ids`; raise one new benign flag (suggested token `writer_basis_empty`) in `benign_flag_tokens`, one counts-only input (suggested `writer_basis_empty_keys`) and one counts-only warning (no key id, allocator id, day or USD, T-167.1.2-22). The flag must not enter `degrade_reasons`. Test beside `test_a_stitched_account_on_the_legacy_roll_says_so_in_the_payload`; assert `degrade_reasons` unchanged and `is_trustworthy` unchanged (the sibling test asserts "never blocking").
2. `_no_capital_ledger_level` keeps its own `not basis[1]` guard (cheap defence). With empties no longer in `writer_basis_raw` it receives `None` for them: same result.
3. `_compare_returns_stamp(..., has_basis)` currently passes `basis is not None`; keep the meaning "row carried a basis" (the stampless counter) or pass the normalized value; either is safe, state which.
4. Venue gating test: an empty basis on `binance`/`okx` stitched or non-stitched raises nothing (mirrors `test_a_stitched_account_on_a_venue_that_writes_no_basis_carries_no_absence_marker`).

**Tests that exercise these paths (a new test can fail first beside them):** `tests/test_allocator_equity_writer_basis.py` (helpers `_member_rows`, `_compose_job`, `_ABSENT_TOKEN`, `_PARTIAL_TOKEN`, `_MISSING_COUNT`, `_STITCHED_COUNT`; the SFH-02 arms at ~1531-1640 and the pinned-sha arms at ~1471-1520: **the all-empty arm changes nothing in those pins**, which strip fields rather than empty them), `tests/test_derive_allocator_equity_job.py`, `tests/test_allocator_equity_no_capital_exit.py`.

## DEBT-09 detail (answers Q3)

**Departed key, probe on HEAD** (throwaway test using `test_allocator_equity_departed.py` helpers; a revoked 10-day key with returns missing on two interior days, `unpriced_days` and one `segment_terminals` level in its `key_inputs` row, paired with a live key; a control with the same payload on a counted key):
- counted control: curve on the hole day equals the live key alone (key absent), flags include `native_unpriced_key_omitted`. PASS.
- departed: curve on the hole day = live + about 462 (the departed key carried through the hole), flags include `missing_return_inside_coverage`. FAIL on HEAD. [VERIFIED: probe run]
- With a 3-line addition in the departed branch (`_dn = read_native_key_inputs(departed_payload)`; if `_dn is not None and _dn.unpriced_days`: set `unpriced_days_by_key[k]` and `segment_terminals_by_key[k] = dict(_dn.segment_terminals)`) the departed curve equals the counted curve to the cent and gains `native_unpriced_key_omitted`: 2 passed. File restored byte-equal; tree clean. [VERIFIED: probe run]
- Do NOT carry over `unpriced_close_day` / the T1 anchoring (counted branch, ~20411-20446): a departed key has a saved anchor by construction (WR-R2-02), and `departed_end_by_key` already ends it.
- `compose_allocator_equity`'s segment loop: `terminals = (segment_terminals_by_key or {}).get(k, {})`, `if any(e not in terminals for e in ends): reasons.add(DegradeReason.KEY_INPUTS_MISMATCH)` and composes unsplit [VERIFIED: allocator_equity_compose.py:766-787]. So a departed key whose row carries `unpriced_days` but not the terminals becomes blocking, same as a counted key. Rows written before the I2 mechanism carry neither field and read `None`, so legacy departed rows are unchanged.

**Stitch source (not probed; design):** the stitch-source branch (`api_key_id in stitch_source_ids and anchor_null_reason != "flow_drop"`, ~20332) fills `source_flows`, `source_dropped_pnl`, `source_writer_basis`, `withheld_by_key`. Add there: read `read_native_key_inputs(source_payload)`; if it has `unpriced_days`, compute `events = {str(d) for d in source_returns[k].index} | {f.utc_day_iso for f in source_flows[k]} | set(source_dropped_pnl[k])` (guard `source_returns.get(k)`), and if `hole_segment_ends(events, unpriced_days)` is non-empty record the key in a NEW set `stitch_source_hole_keys`. After the stitch loop keep only sources of accounts in `stitched_kept` (Pitfall 7). Raise `DegradeReason.KEY_INPUTS_MISMATCH` by extending the existing condition `bool(withheld_by_key) or bool(stamp_mismatch_days_by_key)` (~21143) and add a counts-only warning in the pattern of the `stamp_mismatch_days_by_key` one (~21082: "compose blocks the book as key_inputs_mismatch, %d key(s) ..."). `hole_segment_ends` must be added to the function-local import from `services.allocator_equity_compose` (~19660). No new `DegradeReason`, no TS mirror.

**Existing tests to build on:** `tests/test_derive_allocator_equity_job.py` `_btc_book` / `_btc_payload` / `_compose_btc_book` and `test_compose_leaves_a_btc_key_out_of_an_interior_unpriced_stretch` (the counted-key oracle: 160000 on priced days, 100000 on the hole days); `tests/test_allocator_equity_departed.py` (`_live_and_departed`, `_gate_key(..., sync_status="revoked")`); `tests/test_allocator_equity_native_unpriced.py` (compose-level hole arms). For the stitch source use the `_member_rows` stitched fixture with a native `unpriced_days` + a missing return day on a source.

## DEBT-13 detail (answers Q4)

- Code: `HOLDINGS_CONFLICT_TARGET = "allocator_id,venue,symbol,asof,api_key_id"`, `HOLDINGS_CONFLICT_TARGET_PRE_D10 = "allocator_id,venue,symbol,asof"`, `_NO_MATCHING_CONFLICT_INDEX = "42P10"` and the retry `except APIError as exc:` [VERIFIED: allocator_positions.py:1881-1945]. `from postgrest.exceptions import APIError` (line 60) is used ONLY by that branch [VERIFIED: grep, lines 60 and 1935]: remove the import with it.
- After the change `persist_allocator_holdings` is a single `await db_execute(lambda: _upsert(HOLDINGS_CONFLICT_TARGET))`; a 42P10 propagates unchanged like any other error. Rewrite the docstring and the comment block at 1876-1888 (keep the D-10 rationale for the five-column target, drop the deploy-window paragraphs).
- Tests: `tests/test_persist_holdings_conflict_target.py` has 9 tests [VERIFIED: run, 9 passed]. Fallback-specific (delete): `test_constants_are_the_per_key_and_the_pre_d10_targets` (its PRE_D10 half), `test_42p10_retries_once_on_the_old_target_with_the_same_rows`, `test_42p10_on_the_fallback_itself_propagates_with_no_third_call` (and the parametrized error test's `42501`/`23505` ids stay meaningful). Not fallback-specific (still valuable): `test_the_writers_conflict_target_is_the_migrations_unique_index` (binds the surviving constant to the migration's index), `test_first_attempt_uses_the_per_key_target_and_stamps_every_row`, `test_any_other_error_propagates_after_exactly_one_call`, `test_empty_holdings_returns_zero_with_no_call`. The DEBT-13 test that fails first on today's code: "a 42P10 propagates after exactly one upsert call (no retry)". **Deviation from the CONTEXT bullet "remove test_persist_holdings_conflict_target.py"** is recommended: delete only the fallback tests, keep the file (or move the four survivors), because deleting the file drops the only migration-to-constant pin. Surface this to the planner as a decision (Open Question 4). `test_allocator_positions.py` (`:179`) and `test_allocator_positions_non_ccxt.py` (`:2163`) assert `on_conflict == HOLDINGS_CONFLICT_TARGET` and stay.
- Trigger evidence: CONTEXT's marker-first PROD `pg_indexes` reading (2026-12-07) is the criterion-4 reading; record it in the SUMMARY as counts and index names only. The committed baseline also carries only the five-column index [VERIFIED: baseline.sql:17103 `CREATE UNIQUE INDEX "allocator_holdings_owner_venue_symbol_asof_api_key_key" ... ("allocator_id", "venue", "symbol", "asof", "api_key_id")`; the old index name occurs once, inside the new index's COMMENT text], so the local-stack lane (CI `sql-tests`, `python`, `e2e-seeded`) cannot hit 42P10 either. A re-read at execute time is optional and authorized (marker first, via MCP).
- Down file: header currently says the writer "retries once on the four-column target (HOLDINGS_CONFLICT_TARGET_PRE_D10), so ingestion keeps working on either side. That fallback is the writer's own booked constant: if it has been removed since, roll the writer back FIRST or every holdings poll fails 42P10 the moment this file commits" [VERIFIED: rollback.sql ':THE WRITER' paragraph]. Rewrite to the unconditional form: the fallback is gone; roll the writer back to a build that upserts on the four-column target BEFORE running this file, or every holdings poll fails 42P10 the moment it commits. Comment-only edit; the file must still contain no app-GUC pattern (`scripts/lint-app-guc.mjs` scans `down/` as raw text).
- Do not edit the applied migration's lines 69-82 (Pitfall 8). `supabase/tests/test_allocator_holdings_per_key_unique.sql` mentions 42P10 only as the SQL arm's expected error; unchanged.
- Closed ids to fix in the same PR: delete the four `TODOS.md` blocks (`167.2.1.1.1.1-OKX-DOUBLE-COUNT-BEYOND-REBUILD-WINDOW`, `167.1.2.2.1-WRITER-BASIS-EMPTY-READS-LEGACY`, `164.6.6.2.1-STITCH-DEPARTED-HOLE-SPLIT`, `170.4-HOLDINGS-UPSERT-FALLBACK`); the only non-planning pointer is `docs/runbooks/marksource-okx-history-correction.md:1163`; `.planning/PROJECT.md:95`, `REQUIREMENTS.md` are planning ledgers (records PR). A grep for the four ids in `CLAUDE.md`, `src`, `scripts`, `analytics-service`, `supabase` finds none. Do not touch the sibling entries in those blocks' neighbourhood (`167.1.2.2.1-EMPTIED-CONSTANTS`, `164.6.6.2.1-HOLDINGS-UNITLESS-QTY`, `167.2.1.1.1.1-OKX-OPTION-READ-429-MASKED` stay open).

## DEBT-01 design detail (answers Q1 shape, cutoff)

**Cutoff recommendation: `asof <= "2026-10-28"` (the whole fix day is pre-fix), as a named constant.** Reasoning, honestly bounded:
- The stored row carries no discriminator: pre-fix rows' keys are `asset`, `mark_price`, `total` (CONTEXT) and the post-fix writer writes the same three keys [VERIFIED: allocator_positions.py:812-816 `raw_payload = {"asset": asset, "total": float(qty), "mark_price": mark_price}` plus an optional `price_gap`]. So the cutoff must be time-based.
- The scheduled daily poll stamps `asof D` about 01:00Z on D (unit_switch.py module docstring: "a holdings row stamped asof D is written about 01:00Z on D"), so the 2026-10-28 scheduled row was written about 8 hours BEFORE the 09:00Z merge: pre-fix by construction. [CITED: analytics-service/services/unit_switch.py header; merge instant 09:00:05Z from `git log` of #1141, commit time 2026-10-28 11:00:05 +0200]
- A later manual or same-day poll can overwrite a day's row (upsert), so a 10-28 row may have been re-written after the deploy and be correct. That is at most the 4 rows CONTEXT counted; withholding them costs at most 4 correct days, whereas showing a doubled row as measured violates the success criterion. Conservative direction wins.
- `updated_at` is the last write instant and is already in the projection, but it needs the Railway deploy instant (unknown, deploys follow main CI green) and a timestamp parse; reject for the cost.
- **Unmeasured risk:** if Railway deployed #1141 later than 2026-10-29 01:00Z, the 10-29 scheduled row is also pre-fix and would show as measured. This is measurable read-only (Railway deployments listing for the analytics service; commit of #1141) and should be checked before the plan fixes the constant; if the deploy was later than 01:00Z on 10-29, move the constant one day. Record the reading counts/instants only, no ids.
- Age-out: the series window is `gte("asof", today - 730d)` [VERIFIED: portfolio-exposure.ts:322, 331]. `2026-10-28 + 730 days = 2028-10-27`, so the constant stops mattering by about 2028-10-28 and can then be deleted; put that date in the constant's comment.

**Population caveat (state it in the SUMMARY):** the founder ruling and the 301-row measurement are about CASH rows (USDT/USDC/USD). OKX's `details.upl` is "The sum of the unrealized profit & loss of all margin and derivatives positions of currency" [CITED: okx.com/docs-v5/en/#trading-account-rest-api-get-balance], per currency, so a coin-margined position would put open profit into a NON-cash currency row's `eq` too. `_extract_okx_cash_balances` fixed all currencies at once, but the stored non-cash OKX spot rows before the fix are not in the measured population and not in the ruling. The predicate follows the ruling (cash only); A5 records the residual.

**Withheld set vs measured doubling:** 301 cash rows are withheld, 199 of them had a same-day OKX derivative row (actually doubled). The other 102 were not doubled (eq == cashBal with no open profit) but are withheld by the ruling's wording; rule out any attempt to "keep the 102": deciding which rows were doubled from the same-day derivative row is an estimate, which the founder ruling rejected.

**Copy (DESIGN.md voice, number attached), suggestion only:** band title `Withheld {start} → {end} ({days} days): OKX cash balances read before 2026-10-29 counted open profit twice`; label `{days}d — withheld` at the same `>= 5` day threshold; empty state `No allocation weights before 2026-10-29: OKX cash balances read on or before 2026-10-28 counted open profit twice.` Planner may refine; run the copy census.

**Existing test files covering these series:** `src/lib/portfolio-exposure.test.ts` (30 tests; mocked supabase `holdingsResolver`/`keysResolver`; `row()` and `keyRow()` helpers; ROUTE-08 arms at ~520-552 including "getAllocationSeries still counts the USDT value in its venue weight (where capital sits)" with venues "A"/"B", which stays valid); `AllocationOverTime.test.tsx`; `chart-gaps.test.tsx`; `NetExposureChart` tests; `HoldingsTabPanel.exposure*.test.tsx`; `holding-compare-adapter.test.ts`; `closed-sets.cash-symbols.test.ts`. None of the existing fixtures uses an OKX cash row dated on or before the cutoff [VERIFIED: grep of okx rows in portfolio-exposure.test.ts: BTC spot and BTC-PERP only], so the new behaviour does not break an existing arm; run the five files listed in Validation to confirm. Baseline measured: `portfolio-exposure.test.ts` 30 passed; the five-file set (AllocationOverTime, chart-gaps, holding-compare-adapter, marksource-okx-census-sql, copy-census) 365 passed.

**Recommended standing proof of "no reader shows it" (beyond the unit arms):** a small census test, in the style of `computed-at-reader-census.test.ts`, that lists every `from("allocator_holdings")` (TS) and `table("allocator_holdings")` (Python) call site with a class (`existence`, `count`, `latest-per-key`, `mark-only`, `series-withheld`, `consumer-of-ratio`) and fails on an unclassified new one, so a future reader that presents past levels cannot appear unreviewed. Its anti-vacuity: plant an unclassified call site in a temp tree and assert RED. This turns "a test proves no reader shows ..." into a standing gate rather than a one-time arm.

## Code Examples

### DEBT-01: the new test arms (names are suggestions; each must go RED first on HEAD)
```typescript
// portfolio-exposure.test.ts (uses the file's existing row()/keyRow()/holdingsResolver helpers)
// 1. withholds the day: okx USDT spot on 2026-10-28 plus a binance BTC spot the same day
//    -> no AllocationPoint for the day; gaps contains { start:"2026-10-28", end:"2026-10-28", kind:"withheld_okx_cash_open_profit", days:1 }
// 2. no withheld row enters a weight: the NEXT day (2026-10-29) with okx USDT is a point with okx weight present
// 3. boundary: asof 2026-10-28 withheld, 2026-10-29 shown (the constant is the fix day, inclusive)
// 4. scope: binance USDT pre-cutoff shown; okx BTC spot (non-cash) pre-cutoff shown; okx USDT derivative-typed row shown (isCashHolding is spot-only)
// 5. mixed gap runs: withheld days adjacent to a plain zero-gross skipped day and to a calendar hole keep their own kinds, sorted by start
// 6. getNetExposureSeries pin: same rows -> the okx day is still a point, netUsd/grossUsd from the derivative row only (cash adds nothing)
// 7. all-withheld book -> { points: [], gaps: [withheld...] } (not the honest-empty { [], [] })
```
```typescript
// AllocationOverTime.test.tsx
// 8. points empty + only withheld gaps -> does NOT render "~0 notional"; renders the withheld sentence
// 9. withheld band <title> names "Withheld", plain band keeps the exact factsheet "No data ..." title
```

### DEBT-08: the first-failing test shape (probe-proven on HEAD)
```python
# beside test_a_stitched_account_on_the_legacy_roll_says_so_in_the_payload
rows = _member_rows(measured, measured_payload)
for r in rows:                      # every member stores an EMPTY-but-present basis
    r["payload"]["composed_flows"] = []
    r["payload"]["composed_day_pnl"] = []
payload = await _compose_job(rows)
assert _ABSENT_TOKEN in payload["flags"]            # RED today: flags carry no absent token
assert payload["inputs"][_MISSING_COUNT] == 3
assert payload["degrade_reasons"] == ["inception_unreconciled"]  # nothing the count added
```

### DEBT-09: the first-failing test shape (probe-proven on HEAD)
```python
# departed key with an interior hole; control = the same payload on a counted key
curve = _curve(_book(fake))
assert curve[DAYS[4]] == pytest.approx(_live_level(DAYS[4]), rel=1e-9)   # key absent on the hole day
# RED today for the departed key (curve = live + ~462, flag missing_return_inside_coverage)
```

### DEBT-13: the first-failing test
```python
client, calls = _client(NO_MATCHING_INDEX)           # first upsert raises 42P10
with pytest.raises(APIError) as raised:
    await persist_allocator_holdings(client, _holdings(), ALLOCATOR_ID, API_KEY_ID, ASOF)
assert raised.value is NO_MATCHING_INDEX
assert len(calls) == 1                                # RED today: it retries once on the pre-D10 target
```

## State of the Art

| Old approach | Current approach | When changed | Impact |
|--------------|------------------|--------------|--------|
| Poll stored OKX spot cash from ccxt `total` (= `eq`, includes open profit) | Stored from `cashBal` (`_extract_okx_cash_balances`) | #1141, merged 2026-10-28T09:00Z | New rows are right; stored history rows stay as stored (founder ruling: keep, withhold in readers) |
| Four-column unique index + writer fallback on 42P10 | Five-column index applied on PROD and in the baseline | migration 20261011120000 | The fallback is dead code (DEBT-13) |
| Block on frozen departed/stitch-source rows | Departed keys exempt and flagged (229 MR-01) | Phase 229 | Context for Pitfall 7 |

**Deprecated/outdated:** the "What this cannot reach" bullets for `allocator_holdings` history rows and scenario-commit audit sizes in the (already RETIRED) OKX history-correction runbook: update by a dated CORRECTED note, not by deletion.

## Assumptions Log

| # | Claim | Section | Risk if Wrong |
|---|-------|---------|---------------|
| A1 | The Railway deploy of #1141 completed before the 2026-10-29 ~01:00Z scheduled poll, so no 2026-10-29 row is pre-fix. Not measured (deploy instant unknown; Railway deploys only after main CI is green). | DEBT-01 cutoff | A pre-fix 10-29 row would show as measured; fix = move the constant one day. Measurable read-only before planning. |
| A2 | The daily scheduled holdings poll stamps `asof D` about 01:00Z on D (taken from a module docstring in `unit_switch.py` and a `_UNIT_SWITCH_HOLDINGS_LATEST_SNAPSHOT` comment in `job_worker.py`, not from the cron manifest). | DEBT-01 cutoff | If the poll ran later in the day the 10-28 row could be post-fix; the whole-day rule already covers it conservatively. |
| A3 | A stalled or departed OKX key whose latest poll is on or before the cutoff may exist (the discuss census counted 4 keys holding pre-fix rows, not their max `asof`). | Census, Open Question 1 | If one exists, the Holdings table, exposure card and match AUM show its last pre-fix cash row until it re-polls. |
| A4 | The unit-switch share calculation (`_resolve_unit_switch`) is not materially skewed by a pre-fix inflated USDT row for the keys it runs on. Not measured. | Census | A late or missed switch detection on a switched OKX key; out of this phase's scope, would be its own debt. |
| A5 | Non-cash OKX spot rows (for example a coin-margined position's coin) never carried a measured double count in PROD history. Not measured; the official `upl` description is per currency. | DEBT-01 population caveat | A coin row inflated by open profit stays shown as measured. |
| A6 | The failing-first shape for the stitch-source refusal (not probed): a source row with `unpriced_days` and a missing interior return day composes unsplit today with no `key_inputs_mismatch`. | DEBT-09 | The new test might not fail first; the planner must run it on HEAD (the TODO states the same). |
| A7 | A malformed native field on a departed or stitch-source row should fail the job as corrupt input (consistent with `read_writer_basis` on the same branches) rather than leave the key out by name. | Pitfall 6 | A permanent job failure from one bad departed row; alternative is the counted branch's leave-out-by-name. |

## Open Questions (RESOLVED)

All five were resolved on 2026-12-07 after research: Q1 by the CONTEXT measurement (all 5 OKX keys have a poll after 2026-10-29); Q2 by the CONTEXT amendment (a partial-empty stitched account keeps today's blocking outcome; plan 268-02); Q3 by the CONTEXT scope statement (an absent non-stitched basis raises no flag); Q4 by the CONTEXT decision to trim the test file (plan 268-03); Q5 by plan 268-05's named non-change.

1. **A stalled or departed OKX key whose last poll is on or before the cutoff (DEBT-01 residual).**
   - What we know: `fetchLatestHoldingsPerKey` has no date window and shows a key's last poll; the same latest-per-key class feeds the Holdings table, the exposure card's `cashUsd`, `getMyAllocationDashboard`, the scenario-commit server AUM (parity-bound to `commit_scenario_batch`'s SQL) and `match.py`'s AUM.
   - What's unclear: whether any of the 4 affected keys has `max(asof) <= 2026-10-28` today.
   - Recommendation: before the plan is final, one counts-only, marker-first PROD read (MCP, one query): per OKX key with a cash row dated on or before the cutoff, the count of such keys whose latest `asof` is on or before the cutoff. If 0, record the measured zero in the SUMMARY (same shape as the audit half) and pin the invariant with the census test. If non-zero, bring the count to the founder: the options are a per-row stale-reading marker in the Holdings table (TS, no migration) or leaving the dated last-poll reading as is with the as-of date it already prints; filtering the shared helper is not an option without a migration.

2. **Partial-empty stitched accounts: benign legacy roll (CONTEXT) or keep today's blocking refusal?**
   - What we know: probe on HEAD: one empty member among three composes on a joined basis with calendar holes and is REFUSED today (`writer_basis_mismatch`, `key_inputs_mismatch`). The CONTEXT decision ("any member empty counts as absent") would turn that into a flagged non-blocking legacy roll, which is quieter than today. The success criterion only requires the ALL-empty case.
   - Recommendation: honour the success criterion exactly and keep the partial shape loud: treat an account as absent when ALL members are empty or absent, leave a mixed account on today's path. If the planner keeps the CONTEXT form, the SUMMARY must say it softened a blocking outcome to a flagged one and why.

3. **"Neither falls back quietly" for the plain-absent non-stitched case.**
   - What we know: a pre-D-06/pre-229 row with no basis (absent) on a basis venue still composes on the legacy roll without a flag, "by design"; CONTEXT confines the new flag to the empty case.
   - Recommendation: follow CONTEXT (empty only), and name the absent non-stitched case in the SUMMARY as an unchanged, previously decided behaviour so the verifier does not read "neither" more broadly than the decision.

4. **Delete the whole `test_persist_holdings_conflict_target.py` or trim it?**
   - What we know: CONTEXT says remove the file; four of its nine tests are not about the fallback, one of them the only constant-to-migration-index pin.
   - Recommendation: delete the three fallback tests, keep the rest (rename optional), add the "42P10 propagates after one call" test. Needs the planner's explicit decision recorded in the plan.

5. **Whether the unit-switch share read should also skip withheld rows (A4).**
   - Recommendation: no, record as a named non-change; raise it as a separate debt only if a measurement shows a skew.

## Environment Availability

| Dependency | Required By | Available | Version | Fallback |
|------------|------------|-----------|---------|----------|
| `python3` + pytest + deps (system) | DEBT-08, 09, 13 tests | yes | Python 3.14.3 [VERIFIED: `python3 --version`], suite runs (9 passed, 305 passed) | — |
| mypy | strict gate | yes (local 2.0.0), CI pins 2.4.0 | 2.0.0 local | Do not claim local equals CI: report the version used; CI runs the pinned one |
| vitest (main checkout `node_modules`) | DEBT-01 tests | yes, runs against this worktree via parent resolution [VERIFIED] | 5.0.5 | — |
| `node_modules` inside the worktree | `npm run lint`, `tsc` | NOT present in this worktree (`ls node_modules` empty) | — | Per-plan worktrees nested under the main checkout resolve the parent `node_modules` (vitest proven); `tsc --noEmit` / `eslint` through the parent binary were NOT run here: verify at the first plan, else symlink or `npm ci` |
| PROD read (marker first, MCP) | Open Question 1; optional DEBT-13 re-read | authorized (founder), not used by this research | — | CONTEXT's 2026-12-07 readings |
| Railway read (deploy time of #1141) | cutoff check A1 | not used here | — | Whole-day cutoff already conservative |
| Docker / local stack | not needed (no SQL gate, no migration) | — | — | — |

**Missing dependencies with no fallback:** none.
**Missing dependencies with fallback:** worktree-local `node_modules` (see above).

## Validation Architecture

(`workflow.nyquist_validation` is `true` in `.planning/config.json`.)

### Test Framework
| Property | Value |
|----------|-------|
| Framework | vitest 5.0.5 (TS, jsdom component tests) and pytest <9.2 with pytest-asyncio (`asyncio_mode = auto`) |
| Config file | `vitest.config.ts` (repo root), `analytics-service/pytest.ini` (`testpaths = tests`, `pythonpath = .`) |
| Quick run command (TS) | `node_modules/.bin/vitest run src/lib/portfolio-exposure.test.ts "src/app/(dashboard)/allocations/widgets/allocation/AllocationOverTime.test.tsx" "src/app/(dashboard)/allocations/widgets/lib/chart-gaps.test.tsx"` |
| Quick run command (Python) | from `analytics-service/`: `python3 -m pytest tests/test_allocator_equity_writer_basis.py tests/test_allocator_equity_departed.py tests/test_allocator_equity_native_unpriced.py tests/test_persist_holdings_conflict_target.py -q -p no:cacheprovider` |
| Full suite command | `npm run test` (vitest run) and, from `analytics-service/`, `pytest -n auto --dist loadgroup --cov=services --cov=routers --cov=main_worker --cov-report=term-missing --cov-fail-under=80` (the CI line, ci.yml:4881; needs the lane for live-DB modules, so locally run the targeted set) |
| Type gate | from `analytics-service/`: `mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py`; TS: `npm run typecheck` (`tsc --noEmit`) and `npm run lint` |

### Phase Requirements -> Test Map
| Req ID | Behavior | Test Type | Automated Command | File Exists? |
|--------|----------|-----------|-------------------|-------------|
| DEBT-01 | OKX pre-cutoff cash day is withheld: no point, named gap kind, no weight; boundary 10-28 vs 10-29; scope arms | unit (mocked supabase) | `vitest run src/lib/portfolio-exposure.test.ts` | file yes; new arms Wave 0 |
| DEBT-01 | NetExposure unchanged for the same rows | unit | same file | arm Wave 0 |
| DEBT-01 | Named band title/label; empty state does not say "~0 notional" for withheld-only gaps | component | `vitest run "…/AllocationOverTime.test.tsx" "…/chart-gaps.test.tsx"` | files yes; arms Wave 0 |
| DEBT-01 | No unclassified `allocator_holdings` reader (standing census) | static census | `vitest run src/__tests__/holdings-history-reader-census.test.ts` | Wave 0 (new, recommended) |
| DEBT-01 | New copy passes retired-word/term/date census | static | `vitest run src/__tests__/copy-census.test.ts src/__tests__/display-sign-single-source.test.ts` | yes |
| DEBT-08 | all-empty stitched account raises `writer_basis_absent_stitched`; counts; benign; venue-gated; non-stitched empty raises the new flag + counts-only log | integration over `run_derive_allocator_equity_job` with fakes | `python3 -m pytest tests/test_allocator_equity_writer_basis.py -k "empty" -q` | file yes; arms Wave 0 |
| DEBT-09 | departed BTC key with a hole equals the counted key; malformed native field disposes as corrupt input | integration | `python3 -m pytest tests/test_allocator_equity_departed.py -q` (or `test_derive_allocator_equity_job.py -k btc`) | file yes; arms Wave 0 |
| DEBT-09 | joined stitch source with an interior hole blocks `key_inputs_mismatch`; un-joined or non-interior hole does not | integration | `python3 -m pytest tests/test_allocator_equity_writer_basis.py -k "stitch and hole" -q` | arms Wave 0 |
| DEBT-13 | 42P10 propagates after exactly one call; constant gone | unit | `python3 -m pytest tests/test_persist_holdings_conflict_target.py -q` | file yes; arm Wave 0 |
| DEBT-13 | `HOLDINGS_CONFLICT_TARGET` still pinned to the migration's index | unit | same file (kept test) | yes |
| DEBT-13 | down header says writer first | static read | a one-line pin test or `grep -a` check recorded in the SUMMARY (a vitest or pytest arm reading the file is acceptable) | Wave 0 |
| all | strict typing | gate | the mypy command above | yes |

### Sampling Rate
- **Per task commit:** the quick command of the touched side.
- **Per wave merge:** all quick commands plus `copy-census`, `marksource-okx-census-sql.test.ts` (runbook note), `holding-compare-adapter.test.ts`, `closed-sets.cash-symbols.test.ts`, the three analytics equity test files (305 tests baseline, 47.7 s) and mypy.
- **Phase gate:** full vitest, `npm run lint`, `npm run typecheck`, mypy, full pytest on the CI path (or the lane), planning-hygiene lint, then `/gsd-verify-work`.

### PROOF-01 / V-2: what to neuter, what goes RED first, per gate
Each is `cp` file to a backup outside the repo, edit, run, record the verbatim RED line, `cp` back, `cmp`, run GREEN, record. Never `git checkout`/`restore`/`stash`.

| Gate | Neuter edit | Expected first RED (named arm) |
|------|-------------|-------------------------------|
| DEBT-01 withhold | make `isPreFixOkxCash` return `false` (or delete the filter) | the `withholds the day` arm of `getAllocationSeries` |
| DEBT-01 constant | change the cutoff to `2026-10-27` | the boundary arm (10-28 must be withheld) |
| DEBT-01 widget | revert the empty-state branch | the withheld-only empty-state arm |
| DEBT-08 | restore `if _basis is not None:` at the three sites | the all-empty stitched arm (absent token missing) |
| DEBT-08 flag | drop the new flag from `benign_flag_tokens` | the non-stitched empty-basis arm |
| DEBT-09 departed | delete the three lines in the departed branch | the departed-hole arm (curve = live + carried level) |
| DEBT-09 stitch source | delete the `stitch_source_hole_keys` condition from the `KEY_INPUTS_MISMATCH` reason | the stitch-source refusal arm |
| DEBT-13 | re-add the retry branch (restore from backup of the pre-change file) | the "42P10 propagates after one call" arm |

Probe evidence already in hand for the pre-fix side (so the plan can state the RED line it expects): DEBT-08 `AssertionError: assert 'writer_basis_absent_stitched' in [...]`; DEBT-09 `comparison failed` on the departed hole-day equality. A new SQL gate arm is NOT expected (no migration); if one appears, `RED-UNDER:` / `RED-UNDER-M:` twins and `RED-UNDER-SETUP` apply.

### Wave 0 Gaps
- [ ] `portfolio-exposure.test.ts` arms 1-7 above
- [ ] `AllocationOverTime.test.tsx` and `chart-gaps.test.tsx` arms 8-9
- [ ] `src/__tests__/holdings-history-reader-census.test.ts` (recommended, with a planted-tree anti-vacuity arm)
- [ ] DEBT-08 arms in `test_allocator_equity_writer_basis.py`
- [ ] DEBT-09 arms (departed hole, malformed field, stitch-source refusal and its two negatives)
- [ ] DEBT-13 "42P10 propagates" arm and the file trim
- [ ] Framework install: none

## Security Domain

`security_enforcement` is not set in config (absent = enabled).

### Applicable ASVS Categories

| ASVS Category | Applies | Standard Control |
|---------------|---------|-----------------|
| V2 Authentication | no | unchanged |
| V3 Session Management | no | unchanged |
| V4 Access Control | yes | The series read stays on the USER Supabase client under owner RLS (`allocator_holdings_owner_select`) with the explicit `.eq("allocator_id", userId)`; the module must not import the admin client (the test mocks the admin path to throw). The compose job keeps `.eq("allocator_id", ...)` as its tenant boundary. |
| V5 Input Validation | yes (stored JSONB read as untrusted) | `read_native_key_inputs` strict ISO-day and finite-level validation (departed/stitch branches now use it); malformed fields raise by name without echoing stored values |
| V6 Cryptography | no | no secrets read; the exchange raw-payload column and key material are never selected by the TS reader |
| V7 Error handling and logging | yes | Counts-only logs and payload counts: no key id, allocator id, venue id, day or USD (T-167.1.2-22 pattern). The new flag and logs follow it. |
| V8 Data protection | yes | Founder ruling: no PROD write, no row rewrite, no deletion; the GDPR export of stored rows is unchanged (Art. 15 access) |

### Known Threat Patterns

| Pattern | STRIDE | Standard Mitigation |
|---------|--------|---------------------|
| Cross-tenant read of holdings history | Information disclosure | owner RLS + explicit allocator gate (unchanged); admin client never imported |
| A stored value echoed into a log or error | Information disclosure | counts-only logging; error messages that name the field, never the value |
| A malformed worker-written JSONB row crashing or mis-scaling a book | Tampering / DoS | strict reader raises; corrupt input disposes the job by name; hole refusal blocks instead of guessing |
| Silent show of an inflated level as measured | Repudiation / integrity | whole-day withhold with a named, closed gap kind and a standing reader census |
| Dropping the 42P10 fallback while a pre-D10 worker or DB exists | Availability | the five-column index exists on PROD (measured) and in the baseline; the down header now says roll the writer back FIRST |

No migration, no new endpoint, no new input surface: **Q6 answer: no part needs a migration.** If one appears it follows V-3 (apply-test first, PROD auto-applies, reviews before merge, never edit an applied migration).

## Sources

### Primary (HIGH confidence) — files read this session
- `src/lib/portfolio-exposure.ts` (whole file); `src/lib/closed-sets.ts:1203-1224`; `src/lib/latest-holdings-per-key.ts:282-345`; `src/app/(dashboard)/allocations/widgets/allocation/AllocationOverTime.tsx`; `widgets/lib/chart-gaps.tsx`; `allocations/page.tsx:95-125`; `allocations/lib/exposure-props.ts`; `compare/lib/holding-compare-adapter.ts:170-219, 559-760`
- `analytics-service/services/allocator_positions.py:440-489, 690-840, 1876-1945`; `allocator_equity_derive.py:97-197, 2040-2160`; `allocator_equity_compose.py:100-250, 600-930, 1165-1185`; `job_worker.py` (compose job ~19585-21340, `WRITER_BASIS_VENUES` l.482, `_resolve_unit_switch` ~7190-7330); `routers/match.py` ~830-880, 1005-1050; `routers/cron.py:955-990`; `services/equity_reconstruction.py:340-400`
- Tests: `tests/test_allocator_equity_writer_basis.py` (~190-232, 1150-1175, 1335-1380, 1380-1642, 1669-1683, 1908-1968), `tests/test_persist_holdings_conflict_target.py` (whole), `tests/test_allocator_equity_departed.py:1-185`, `tests/test_derive_allocator_equity_job.py:3700-3870`, `tests/test_allocator_positions.py:165-200`, `tests/test_allocator_positions_non_ccxt.py:2098-2166`, `src/lib/portfolio-exposure.test.ts` (selected), `src/__tests__/marksource-okx-census-sql.test.ts:625-670`, `src/__tests__/supabase-migrate-test-first.test.ts:2135-2175, 2355-2385`
- `supabase/migrations/down/20261011120000-rollback.sql` (header), `supabase/migrations/20261011120000_allocator_holdings_per_key_unique.sql` (header), `supabase/migrations/20260420073003_allocator_holdings.sql` (trigger), `supabase/schema/baseline.sql:17103-17107`, `.github/workflows/supabase-migrate.yml` (push-step comment block), `.github/workflows/ci.yml:4744-4745, 4881`
- `docs/runbooks/marksource-okx-history-correction.md` (header, "What this cannot reach"), `TODOS.md` (the four entries), `.planning/REQUIREMENTS.md`, `.planning/ROADMAP.md` (Phase 268), `268-CONTEXT.md`, `DESIGN.md:430-445`, `CLAUDE.md`, `AGENTS.md`
- Review precedent: `.planning/milestones/v1.22-phases/229-*/229-REVIEW-R1-SFH.md` (SFH-229-01), `.planning/milestones/v1.20-phases/167.1.2.2.1-*/167.1.2.2.1-REVIEW.md` (R2-WR-03)
- Runs this session: vitest (30 passed; 365 passed over five files), pytest (9 passed; 305 passed), three throwaway probes (DEBT-08, DEBT-09, and a 292-test regression run with the DEBT-08 patch), each followed by `cmp`-verified restore and a clean `git status`.

### Secondary (MEDIUM confidence)
- [CITED: okx.com/docs-v5/en/#trading-account-rest-api-get-balance] `details.eq` "Equity of currency", `details.cashBal` "Cash balance", `details.upl` "The sum of the unrealized profit & loss of all margin and derivatives positions of currency." (fetched, chunk 100000-200000). In-repo docstring `allocator_positions.py:448-457` states `eq = cashBal + upl` "verified in tests/cassettes/okx/happy.yaml" (cassette not opened).

### Tertiary (LOW confidence)
- Poll timing (`about 01:00Z`) from a module docstring and a comment, not from the cron manifest (A2).

## Metadata

**Confidence breakdown:**
- Standard stack: HIGH, nothing new; every module read.
- Architecture: HIGH for DEBT-08/09/13 (probe-verified fixes), MEDIUM-HIGH for DEBT-01 (one residual reader class unmeasured).
- Pitfalls: HIGH, each tied to a read line or a run.

**Research date:** 2026-12-07
**Valid until:** about 2026-12-21 for line anchors (`job_worker.py` moves often; re-anchor by symbol at plan time, per the repo's cite-by-symbol rule). The cutoff and population caveats do not expire.
