# Phase 277: PAGINATE - Research

**Researched:** 2026-12-07
**Domain:** PostgREST `max_rows` truncation in the supabase-js (TS) and supabase-py (Python) read layers; static census gates
**Confidence:** HIGH on the census and the sites (every row below was produced by a scanner run at HEAD `3c0a3cb34` and read in source); MEDIUM on the reason-class judgement calls (flagged `[ASSUMED]`, see Assumptions Log)

<user_constraints>
## User Constraints (from CONTEXT.md)

### Locked Decisions

#### Scope of the census
- The census covers both read layers that talk to PostgREST: the Next.js app (`src/**/*.ts(x)`, tests excluded) and the analytics service (`analytics-service/**/*.py`, `tests/` excluded). The Python service's supabase-py reads hit the same `max_rows` cap, and the goal names the class, not one layer. `scripts/` (operator tools) and test files are out of the census. Their omission is recorded in the census header with that reason.
- `.rpc()` calls returning SETOF are capped too but are not `.select()` chains. They are recorded in the census header as a named, unmeasured residual, not fixed here (see Deferred).

#### What counts as a defect and what fixes it
- A site is a defect when its filtered row set can grow past 1000 rows with time or with platform growth, for example every strategy, every row of a per-strategy daily series, or every token. A site bounded by construction is classified with a reason from a closed set and left alone. That covers a primary-key or unique-key equality, an `.in()` over an input list that is itself bounded, a closed reference table, or a mutation filtered to one row.
- Each defect site gets one of the three fixes DEBT-04 names. A COUNT (`count: "exact"`, with `head: true` for reads) applies when only the number is used. Pagination applies when every row is needed. An explicit `.limit(N)` with a comment saying why applies when a bounded top-N is the intended meaning. A `.limit()` that equals or exceeds the 1000 cap must detect reaching it and fail loud or report truncation by name. It never treats the page as whole (repo precedent: `HoldingsReadTruncated`, `drain-by-id.ts`, `paginated_select`'s `PaginatedSelectTruncated`).
- `cron/cleanup-ack-tokens` reports its deletion count from `count: "exact"` on the DELETE, not from the length of a RETURNING body.

#### Gate design
- The gate is a static census scanner for each layer. A TS scanner runs as a vitest test, and a Python AST scanner runs as a pytest under `analytics-service/tests/` (precedent: `test_benchmark_since_census.py`). Each fails with file, line, table and the three remedies when a chain is unbounded and not accounted for.
- Chains bounded by syntax are accepted automatically: `.limit`, `.range`, `.single`, `.maybeSingle`/`maybe_single`, `head: true`, and a primary-key `.eq("id", …)`. Every other unbounded chain needs an entry in a tracked ledger that names the file, table and enclosing function, with a reason class from the closed set above. The ledger is the itemised census of bounded-by-construction sites. Defect sites are fixed, not ledgered.
- The gate also fails on a stale ledger entry, meaning one that no longer matches a real site, and on an unknown reason class. Both are tested with a red and a green fixture, and PROOF-01 neuters each arm on the real scanner.
- The ledger is not shrink-only. Other phases legitimately add key-bounded reads, and a new entry carries a reviewed reason in its PR diff. It must never be used to excuse a growth-table read. The ledger header says so.

#### Decided autonomously
- [Fix mechanics] Q: "Add a SQL aggregate RPC for the marketing AUM sum and the discovery aggregates?" → Selected: "No new migrations in this phase. Use COUNT or pagination from the client, unless research shows a site cannot be fixed without one, and then stop and report." — avoiding a migration keeps every change in application code, which a later phase can replace with an RPC at no cost.
- [Fix mechanics] Q: "Which pagination helper?" → Selected: "Reuse the existing ones. Python: `paginated_select` in `services/db.py`. TS: `drain-by-id.ts`'s keyset discipline, or one small shared `.range()`/keyset helper in `src/lib` if no existing one fits. No per-site hand-rolled loops." — internal helper choice, local to the sites.
- [Fix mechanics] Q: "Page order for the cron sweeps?" → Selected: "A total order on the `id` primary key; stop on an empty page, never on a short one." — internal read shape, repo precedent in `drain-by-id.ts`.
- [Gate] Q: "Ledger keyed by line number?" → Selected: "No. Key by file, table and enclosing function, plus an ordinal when one function holds several chains on the same table." — line numbers drift (the `[164.7-CITATION-DRIFT-01]` class), and the key format is internal to the gate.
- [Gate] Q: "Where does the TS gate run?" → Selected: "As a vitest test in the existing frontend shards, so the `frontend` aggregator already gates it; the scanner itself in `scripts/`." — moving it into another job later is a one-file change.

### Claude's Discretion
- Plan split and wave layout (for example census and gate, then TS fixes, then Python fixes), page sizes, exact ledger file names and the reason-class vocabulary, as long as the decisions above hold.

### Deferred Ideas (OUT OF SCOPE)
- `.rpc()` set-returning calls under the same `max_rows` cap. They are recorded in the census header as unmeasured and are not fixed in this phase.
- SQL aggregate RPCs for the marketing AUM sum and the discovery aggregates, if client-side pagination ever proves too slow.
</user_constraints>

<phase_requirements>
## Phase Requirements

| ID | Description | Research Support |
|----|-------------|------------------|
| DEBT-04 | No unbounded `.select()` on an unbounded-growth table can silently truncate at PostgREST's 1000-row cap. The census is re-measured at HEAD and itemised site by site. Each site uses a COUNT, `.range()` pagination, or an explicit `.limit()` that says so. A test or static gate fails on a new unbounded site. Named candidates: `sync-funding` and `reconcile-strategies` sweeps, `allocator/scenario/commit` holdings recompute, `queries.ts` discovery aggregates, marketing headline AUM sum, `cron/cleanup-ack-tokens`'s reported deletion count. | Section "The census" (104 TS + 72 Python sites itemised, with class), "Defect list" (38 fix sites with a fix each), "Named candidates" (5 of 6 are defects, `scenario/commit` is closed at HEAD), "Gate design" (two scanners, one ledger, 8 neuterable arms), "Validation Architecture". |
</phase_requirements>

## Summary

The "7 remaining sites" figure in TODOS.md is wrong by a factor of about four, and the shape of the problem is different from what the entry says. Re-measured at HEAD with a scanner that follows the two visibility wrappers, builder variables and `paginated_select`, there are **104 unbounded `.select()` chains in `src/`** and **72 in `analytics-service/`** (176 total). Of these 176, **137 are bounded by construction**, **31 are chain defects** (20 TS, 11 Python), **1 is a Python count-only read** that needs `head=True`, and **7 are operator-script chains** in `analytics-service/scripts/` whose inclusion is an open scope question (Open Question 2). A further **6 sites outside the 176** are limit-over-cap defects (below), and one more is latent at a config extreme. That is **38 sites to fix** (31 + 1 + 6), plus the 7 script chains if the planner includes them.

Two findings change the plan and were not in CONTEXT. **(1) A second defect class hides behind `.limit()`.** CONTEXT auto-accepts `.limit`, but a `.limit(N)` with N above 1000 is truncated by PostgREST exactly like an unbounded read, and the code believes it got N. Six sites do this today: the audit-log CSV export (`.limit(10000)`), four reads in the GDPR Art. 15 export (`limit(EXPORT_PER_TABLE_ROW_CAP)` = 50,000, `+ 1` twice, and `EXPORT_PARENT_ID_CAP` = 2000, whose `length > CAP` truncation checks can never fire), and the Python `_load_db_fills` (`.limit(50_000)`). The gate needs a `limit-over-cap` arm or it accepts the exact failure DEBT-04 names. **(2) The worst Python defects are not the ones CONTEXT names.** `cron_sync` reads every active `api_keys` row (the twin of the two TS sweeps), the match engine's `_load_candidate_universe` reads every published strategy, and position reconstruction reads every fill and every daily snapshot of a strategy in ascending order (so the OLDEST 1000 survive).

Of the six named candidates, five are confirmed defects with a fix recipe below. **`allocator/scenario/commit`'s holdings recompute is already closed at HEAD**: it reads through `fetchLatestHoldingsPerKey`, whose two row-returning reads (`api_keys` ids and the per-key `allocator_holdings` rows) are each `.limit(HOLDINGS_ROW_CAP)` followed by a `>=` check that returns a named error (its other three reads per key are `.limit(1)`) (`src/lib/latest-holdings-per-key.ts`, introduced by commit `a953d5b5b`, Phase 167.1.2 PR C4). The route contains no `.from()` chain at all. The TODOS pointer to it is stale and is deleted at ship.

**Primary recommendation:** one new generic keyset helper in `src/lib` (the numeric-only `drainById` cannot serve uuid-keyed tables), reuse `paginated_select` unchanged in Python, a TS scanner in `scripts/unbounded-select-census/` modelled on `scripts/copy-census/`, a Python AST test modelled on `test_benchmark_since_census.py`, one shared ledger file, and a `limit-over-cap` gate arm. Fix the 38 defect sites in three tiers; ledger the 137 bounded sites with a reason class. CONTEXT's closed set covers only 58 of those 137, so the vocabulary needs five judged classes covering the other 79, which need founder confirmation (Open Question 1).

## Architectural Responsibility Map

| Capability | Primary Tier | Secondary Tier | Rationale |
|------------|-------------|----------------|-----------|
| Cron sweep reads (`sync-funding`, `reconcile-strategies`) | API / Backend (Vercel cron route, service-role client) | Database | The route owns the read and the `total_candidates` envelope; the DB only serves pages. |
| `cron_sync`, match universe, position reconstruction reads | API / Backend (analytics-service worker/router) | Database | Python service owns these reads via supabase-py; `paginated_select` lives there. |
| Marketing headline AUM, discovery aggregates | Frontend Server (SSR, anon/user client) | Database | Server components read with the anon or cookie client; no new RPC allowed (CONTEXT). |
| Deletion count on `used_ack_tokens` | API / Backend | Database | The DELETE's `Prefer: count` header is a PostgREST feature; the route reports it. |
| The census gate | CI / test tier (vitest + pytest) | scripts/ (scanner mechanism) | A static scan, no runtime tier involved. |

## Standard Stack

No new external package is installed by this phase. `typescript` (devDependency `^6`, installed 6.0.3) is the existing AST engine for the TS scanner; Python uses stdlib `ast`.

### Core
| Library | Version | Purpose | Why Standard |
|---------|---------|---------|--------------|
| `typescript` | 6.0.3 installed, `^6` declared [VERIFIED: package.json:75, node_modules/typescript/package.json] | AST for the TS scanner (`ts.createSourceFile`, no program) | Already used by `scripts/copy-census/scan.ts` and `src/lib/seam-log-coverage.test.ts` (`import ts from "typescript"`, "an existing dev dependency; nothing was installed for this"). |
| `@supabase/postgrest-js` / `supabase-js` | 2.118.0 both [VERIFIED: node_modules package.json] | `.range()`, `.gt()`, `.order()`, `delete({ count })` | Installed client; `delete({ count })` signature checked below. |
| `vitest` | 5.0.5 installed [VERIFIED: node_modules/vitest/package.json] | TS gate runner | Existing; `scripts/**/*.test.{ts,tsx}` is in the include globs. |
| `pytest` / `pytest-xdist` / `mypy==2.4.0` | `pytest<9.2`, xdist present [VERIFIED: analytics-service/requirements-dev.txt:43,51,53] | Python gate runner, strict type gate | Existing. |

### Existing helpers to reuse (do not rebuild)
| Helper | Where | Fit for this phase |
|--------|-------|--------------------|
| `paginated_select(builder, order_by, page_size=1000, hard_cap_pages=1000, truncation_hint=None)` | `analytics-service/services/db.py` | Python fix for every pagination site. Verbatim signature: `def paginated_select(builder: SyncSelectRequestBuilder, order_by: tuple[tuple[str, bool], ...], page_size: int = 1000, hard_cap_pages: int = 1000, truncation_hint: str \| None = None) -> list[dict[str, Any]]` [VERIFIED: services/db.py:477-483]. Raises `PaginatedSelectTruncated`. |
| `chunked_in_query(build_chunk_query, ids, *, id_field, page_size=200)` | same file | Already bounds an IN-list to 200 ids and reports a coverage gap; does NOT bound rows per chunk (see Pitfall 3). |
| `drainById` | `src/lib/drain-by-id.ts` | **Does not fit uuid tables.** It is typed `Row extends { id: number }` and fails a page whose id is not an integer: `if (typeof id !== "number" \|\| !Number.isSafeInteger(id)) { return fail(\`page ${page + 1} returned a row without an integer id\`); }` [VERIFIED: drain-by-id.ts:73, 96, 135-137]. `strategies.id`, `api_keys.id` and `trades.id` are `"uuid"` [VERIFIED: supabase/schema/baseline.sql:14883, 14354, 16442]. So it serves `csv_daily_returns` only. |
| `.range()` page loops | `src/lib/portfolio-exposure.ts`, `src/app/(dashboard)/compare/lib/holding-compare-adapter.ts`, `src/lib/discovery/shared-account-partners.ts` | Three hand-rolled loops; the third stops on a short page (`if ((page.data?.length ?? 0) < PAGE) break;`). They are precedent, not a helper. |
| `HOLDINGS_ROW_CAP` + `>=` check | `src/lib/latest-holdings-per-key.ts` | Precedent for the "explicit limit that detects reaching the cap" fix. `export const HOLDINGS_ROW_CAP = 1000;` and `if (keys.length >= HOLDINGS_ROW_CAP) { return { data: null, error: { message: "api_keys id read reached the row cap" }, ...` [VERIFIED: latest-holdings-per-key.ts:63, 405-412]. |

**Installation:** none.

**Version verification:** `npm view` was not needed (no package is added). Installed versions above were read from `node_modules/*/package.json` this session.

## Package Legitimacy Audit

No external package is installed, added or upgraded by this phase. The Package Legitimacy Gate does not apply.

**Packages removed due to [SLOP] verdict:** none
**Packages flagged as suspicious [SUS]:** none

## Project Constraints (from CLAUDE.md)

- **AGENTS.md:** "This is NOT the Next.js you know ... Read the relevant guide in `node_modules/next/dist/docs/` before writing any code." Applies to the route and page edits (cron routes use `export const dynamic = "force-dynamic"`; the marketing page is an async server component). The executor reads the guide before touching them. This research proposes no new Next.js API.
- **No DB access from research or from the phase's tests against shared TEST/PROD.** The proof of `delete({ count })` semantics must run on the local-stack lane or be an explicit `[ASSUMED]` (Open Question 8). Never run a statement against the linked (PROD) CLI project.
- **CHANGELOG on every ship** (`## [X.Y.Z.B] - YYYY-MM-DD`, repo vocabulary `### Fixed/Added/Changed/Removed/Tests/Notes`), written before the push in the `chore(release)` commit with VERSION and package.json byte-equal. Never write the CI-skip tokens in any message.
- **TODOS.md holds open work only:** the ship deletes the entries it closes in the same PR and names them in the CHANGELOG. The entry to delete is TODOS.md entry 4 of the v1.16 Phase-141.2 SEAMFIX list, "CLASS — unbounded `.select()` on unbounded-growth tables (7 remaining sites)" (found by `grep -n 'CLASS — unbounded' TODOS.md` at line 1838). LOW and Info review survivors are NOT booked in TODOS.md.
- **Ship branch must change nothing under `.planning/`.**
- **Testing:** gates must be able to fail (neuter, see RED, restore from a byte backup `cp` + `cmp`, never `git checkout/restore/stash` on uncommitted work); always `grep -a`; a new `supabase/tests` file moves censuses (not applicable, no SQL here); pytest only from `analytics-service/`; never `importlib.reload` in tests; CI mypy strict covers `services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py` (not `tests/`) [VERIFIED: .github/workflows/ci.yml:4745].
- **M-0916 / cron envelopes:** stable codes, never raw DB messages, on every touched route (see Open Question 5: two touched routes currently return raw messages).
- **Public repo:** no home paths, PROD ids or secrets in tracked text. This file uses repo-relative paths only.
- **No AI authorship attribution trailers** in commits (user memory), and the attribution lines from the harness reminder govern commit/PR footers.
- **Code review is MEDIUM+ only; migrations need extra reviewers** (no migration in this phase).

## The census

### Method, and what each refinement removed

Two throwaway scanners existed at the start (141 TS, 91 Python). Both were rebuilt with the refinements below and re-run at HEAD. Predicates are stated in full under "Code Examples" so the gate can be written without the throwaway files.

**TS** (768 files scanned: `src/**/*.ts(x)` minus `__tests__/`, `*.test.*`, `*.spec.*`, `*.test-utils.*`):

| Stage | Chains left unbounded | Delta | What it removed |
|---|---|---|---|
| R0, bare chain `from("x")…select(…)` with no `limit/range/single/maybeSingle/csv/head` | 143 | | The throwaway census saw 141. The two extra are chains it could not see: `.from(spec.source_table)` (a non-literal table) and a `.from` reached through a cast variable in `queries.ts`. |
| R1, wrapper-aware (`withPublishedOnly`, `withPublishedOrOwner` only, an allowlist, not `/^with[A-Z]/`) | 129 | -14 | Chains whose bound comes AFTER the wrapper: 9 `.single/.maybeSingle` factsheet reads, `strategies/browse` (`.order().limit()`), `getSharedAccountPartners`' strategies read (`.order().range()`), `getFactsheetDetail`, `readPeerRanks`, `readRecordSpan`. |
| R2, builder-variable-aware (`let q = …select(); q = q.limit()`, transitive through reassignment) | 123 | -7 (combined R1+R2 = -21) | `SyncPreviewStep` csv page, `admin/compute-jobs` (`.range`), `benchmark-source`, `composite-read-path`, `for-quants-leads-admin`, the dynamic GDPR chain (`.order().limit(EXPORT_PER_TABLE_ROW_CAP + 1)`, which is a limit-over-cap defect, see below), `getMyAllocationDashboard` csv page. |
| R3, primary-key `.eq("id", …)` | **104** | -18 | PK-bounded reads. |

Variable-following merges every same-named identifier in the enclosing function and ignores branches. That is acceptable for a census (it can only over-accept a chain whose bound sits in a different branch) but the 7 variable-removed chains above were each read and are bounded on the path that matters; the gate should record them as `via=var` in its output so a reviewer can see them.

**Python** (`analytics-service/**/*.py` minus `tests/`, `.venv`, `__pycache__`; 200 `.table(...)…select` chains; 128 syntactically bounded):

| Stage | Left unbounded | Delta |
|---|---|---|
| R0 bare chain (matches CONTEXT's 91) | 91 | |
| `.not_` property step-over, builder passed as the FIRST argument of `paginated_select(...)`, builder variable followed within the function | **72** | -19 |
| `.eq("id", …)` | 72 | 0 (no Python chain is PK-`id` bounded and otherwise unbounded) |

The 19 Python chains removed by following were each read at HEAD: 11 hand the builder to `paginated_select`, directly or through a `builder` / `batches_query` variable (`match.py` allocator_holdings history, `match_eval.py` match_batches and match_candidates, `exchange.py` trades and position_snapshots, `analytics_runner.py` position_snapshots, `job_worker.py` csv read, `bybit_reconcile.py` x3, `deribit_acceptance.py`); 6 are keyset or cursor loops with `.limit(<1000-row page>)` plus a `.gt` cursor (`benchmark.py` x2, `nav_marks.py`, `analytics_runner.py` csv read, `okx_archive_job.py` csv read, `job_worker.py` daily-returns read); 1 is `internal.py` api_keys with `.maybe_single()`; 1 is `match.py:3277`, the cron allocator page `.order("id").limit(CRON_BATCH_SIZE + 1)` (limit-class L-4 at the knob maximum). None is a missed defect. Several of the keyset loops stop on a short page, so the Python gate's header should say that the short-page stop is accepted only while hosted `max_rows` stays at 1000 (Open Question 4).

Python needs the `.not_` step-over because `.not_.in_(...)` is a property access, not a call, and breaks a naive chain walk. 12 Python `.table(...)` calls take a module constant instead of a literal (`supabase.table(_STRATEGY_SYNC_CURSOR_TABLE)`); 2 of them are unbounded selects (`cron_sync`'s cursor read and `read_flow_prices`). The scanner records the table as `<NAME>`, and the gate must treat a non-literal table as one it cannot name, accepted only through a ledger row keyed on the constant's name.

### The `.in()` stage (the one the first draft was missing)

CONTEXT's closed set says "an `.in()` over an input list that is itself bounded". Reading all 176 sites splits `.in()` three ways, and only the first is a bound:

1. `.in(<PK or unique column>, list)` returns at most `list.length` rows, so it is bounded iff the list is. **44 sites** (24 TS, 20 Python).
2. `.in(<foreign key>, list)` returns up to `list.length x fan-out` rows. It is bounded only if that product stays under 1000. Sites: `contact_requests` by manager strategies, `strategy_keys` by key ids, `portfolio_strategies` by strategy ids, `strategies` by manager ids, `match_decisions` by allocator ids. These are the **fan-out defects** (Tier 3 and the admin roster).
3. `.in("role" | "kind" | "status" | "alert_type", [...])` is a filter over a closed vocabulary, not a bound. `admin/page.tsx`'s pending queues and `admin/match/allocators`' roster use it and are unbounded.

An `.in()` list can itself exceed 1000 (URL length aside, a unique-column `.in()` over 1500 ids returns 1000 rows). `chunked_in_query` caps the list at 200 ids per request for exactly this reason, and the TS `shared-account-partners` loop chunks at `IN_CHUNK = 100`.

### Classification result

Closed set from CONTEXT, **plus five judged classes the research had to add** because 79 of the 137 bounded sites fit none of the four locked ones (the locked classes cover 58: 5 `UK`, 44 `IN`, 4 `REF`, 5 `MUT`). Each added class is a reviewed claim, not a free pass; they are listed so the founder can confirm or reject them (Open Question 1).

| Class | Meaning | TS | Py | Locked? |
|---|---|---|---|---|
| `UK` | equality on a PK or unique key | 3 | 2 | yes |
| `IN` | `.in(<unique col>, list)` with a bounded list (list derivation stated per site) | 24 | 20 | yes |
| `REF` | closed reference table or curated platform list (`discovery_categories`, `compute_job_kinds`; `decks` has `decks_read ... USING (true)`, no owner column and no user INSERT policy, so it is founder-curated `[ASSUMED]`) | 4 | 0 | yes |
| `MUT` | mutation filtered to at most a few rows by a unique key | 5 | 0 | yes |
| `PS` | **parent-scoped entity set**: rows one parent (a user, a portfolio, a composite, a partner cohort) owns, created by that parent's own explicit action, with no time-driven writer and no DB cap. A user's portfolios, keys, favourites, a portfolio's holdings. | 43 | 26 | **no, judged** |
| `UIS` | bounded by a partial unique index (`portfolio_alerts_dedup_unacked`, `scenario_shares_one_active_idx`, `compute_jobs_one_inflight_per_kind_strategy`) | 4 | 1 | **no, judged** (arguably `UK`) |
| `WC` | bounded by a writer-side constant (`TOP_N_CANDIDATES = 30`, `TOP_N_EXCLUDED = 50` per `match_candidates` batch) | 1 | 1 | **no, judged** |
| `RET` | bounded by a retention sweep that runs (`_retention_sweep(keep=7)`) | 0 | 1 | **no, judged** |
| `OP` | operational singleton (`cron_runs` rows with `status='running'` for one cron name) | 0 | 2 | **no, judged** |
| defect, Tier 1/2/3 | see below | 9 / 4 / 7 | 4 / 2 / 5 | |
| `CNT` | count-only read missing `head=True` | 0 | 1 | |
| `DEF-SCRIPT` | operator scripts | 0 | 7 | decision pending |

`PS` is the load-bearing judgement. Its honest definition is "bounded by human usage, not by construction": there is no cap in the schema or the API for a user's portfolios, keys or favourites (a search for per-user caps found none; that is an absence, so `[ASSUMED]`, not `[VERIFIED]`). The alternatives are (a) accept `PS` as a ledgered class with a header sentence saying so, (b) give each of the 79 `PS`/`UIS`/`WC`/`RET`/`OP` sites an explicit `.limit(N)` that detects its cap. Recommendation: (a), because (b) adds 79 truncation paths with user-visible "showing first N" semantics to code that has no such UI. The gate must still refuse `PS` for any table that has a time-driven writer; the ledger header says so.

Two refinements the planner must keep when writing ledger rows: the Python `portfolio_strategies` reads are followed by `assert_portfolio_within_cap` with `MAX_PORTFOLIO_STRATEGIES = 100` [VERIFIED: analytics-service/services/portfolio_limits.py:26, 29-43], so a truncated 1000-row read would still be refused; and `match_batches` per allocator is `RET`-bounded only because `def _retention_sweep(allocator_id: str, keep: int = 7) -> int:` keeps the newest 7 [VERIFIED: routers/match.py:2353-2355], which is a runtime sweep, not a constraint, so the note must say so.

### Defect list (38 sites) with the recommended fix

Tally: 31 chain defects (20 TS = 9 Tier 1 + 4 Tier 2 + 7 Tier 3; 11 Python = 4 + 2 + 5), 1 Python count-only (`CNT`), and 6 limit-over-cap sites (5 TS: audit-log export + 4 GDPR reads; 1 Python: `_load_db_fills`). The 6 limit-class sites are not among the 176 chains: they ARE bounded syntactically (`.limit` is present) and are only caught by the `limit-over-cap` arm.

Tier 1 is a silent wrong answer or silent drop visible to users or ops; Tier 2 is admin-only or a bounded-by-day growth; Tier 3 is fan-out or work-queue growth that is unlikely to reach 1000 soon but is not bounded by construction. The tiering is a recommendation (Open Question 6); every site in the list is a defect under CONTEXT's definition.

**Tier 1, TS (9 chains):**

| # | Site | What breaks | Fix |
|---|---|---|---|
| T1-1 | `app/api/cron/sync-funding/route.ts`, `handle` | Enqueues `sync_funding` for the first 1000 strategies only, reports `total_candidates: rows.length` (truncated) as truth. | Keyset-drain `strategies` ordered by `id` (uuid) through the new helper; `total_candidates` = drained total. Detail below. |
| T1-2 | `app/api/cron/reconcile-strategies/route.ts`, `handle` | Same, plus a `last_sync_at` cutoff. | Same helper. |
| T1-3 | `app/api/cron/cleanup-ack-tokens/route.ts`, `handle` | `deleted: data?.length ?? 0` reports at most 1000 when more were deleted (the deletion itself is not capped; only the RETURNING body is, per the TODOS entry, `[ASSUMED]` for the PostgREST side). | `.delete({ count: "exact" }).lt("used_at", cutoff)` without `.select()`; report `count`. Detail below. |
| T1-4 | `app/(marketing)/page.tsx`, `getSocialProofStats` (the `aum` chain) | The "AUM tracked" headline sums at most 1000 strategies' `aum`. | Page the `aum` read with `.order("id").range()` (or the helper) and sum; on helper error return the existing `aum: null` dash path. `id` and `aum` are both in `STRATEGY_PUBLIC_COLUMNS_ARR` [VERIFIED: src/lib/constants.ts:236-237 `export const STRATEGY_PUBLIC_COLUMNS_ARR = [` / `"id",`, and :248 `"aum",`], which `src/lib/anon-strategies-projection.test.ts` treats as the anon-readable set. A TS column list is not a database GRANT: whether the anon role may ORDER BY `id` was not read from a GRANT (`[ASSUMED]`; the existing count read selects `"id"` with `head: true`, which does not project it). If `.order("id")` returned 42501 the stat would turn into the permanent dash path (`aum: null`) with a Sentry event, a loud failure and not a wrong number, but still a regression; the lane test should run the page read as the anon role. |
| T1-5 | `lib/queries.ts`: `getPercentiles` (2 chains, categorised and uncategorised), `getOwnRowPercentiles`, `getStrategiesByCategory`, `getPopulatedCategorySlugs` | Percentile ranks, category lists and the populated-slug set are computed over the first 1000 published strategies. | Page each read; all five go through `withPublishedOnly(...)`, then `.order("id")` + the page factory. `getPopulatedCategorySlugs` only needs distinct slugs; paging it is still the no-migration fix. |

**Tier 1, TS limit-over-cap class (5 sites):**

| # | Site | What breaks | Fix |
|---|---|---|---|
| L-1 | `app/api/me/audit-log/export/route.ts`: `.limit(10000)` | CSV compliance export silently returns at most 1000 rows while its comment calls 10000 "the hard row ceiling" (BLOCK-1). | Page with `.range()` up to the 10000 ceiling, stable order `created_at desc` plus `id`; on reaching the ceiling return an explicit truncation signal (a response header or a 500 `export_truncated`, the GDPR precedent). |
| L-2a..d | `lib/gdpr-export.ts` `fetchRowsForSpec`: direct `.limit(EXPORT_PER_TABLE_ROW_CAP)`, projected `.limit(EXPORT_PER_TABLE_ROW_CAP + 1)`, parent-id probe `.limit(EXPORT_PARENT_ID_CAP)`, indirect chunk `.limit(EXPORT_PER_TABLE_ROW_CAP + 1)` | `EXPORT_PER_TABLE_ROW_CAP = 50_000`, `EXPORT_PARENT_ID_CAP = 2000` [VERIFIED: gdpr-export.ts:111, 136]. Every read stops at 1000, so `sourceArr.length > EXPORT_PER_TABLE_ROW_CAP` (the `sourceArr.length > EXPORT_PER_TABLE_ROW_CAP` check in `fetchRowsForSpec`) and the parent-id truncation flag can never fire: a data subject with over 1000 rows in any table gets a silently incomplete Art. 15 export. | Replace each with a paged read capped at CAP + 1 rows so the existing `source_truncated` / `parent_id_truncated` semantics become true. Read `getOrderColumn(spec)` first: if the order column is not unique, add `id` as a tiebreak. This is the most legally sensitive defect in the set; it deserves its own plan. |

**Tier 1, Python (4 sites + 1 limit-over-cap):**

| # | Site | What breaks | Fix |
|---|---|---|---|
| P1-1 | `routers/cron.py` `cron_sync`: `api_keys` where `is_active` and `disconnected_at IS NULL`, with the strategies embed | The cron sync tick covers the first 1000 connected keys. (PROD held 42 active keys on 2026-10-09 per the in-code comment, so this is a growth defect, not a live one.) | `paginated_select(builder, order_by=(("id", False),), truncation_hint=...)`. The existing `except Exception` already turns a failure into the 500 `cron_sync: api_keys SELECT failed`. |
| P1-2 | `routers/match.py` `_load_candidate_universe`: `strategies` where `status='published'` | The match engine's candidate universe is the first 1000 published strategies; every allocator is scored against a truncated catalogue. | `paginated_select` ordered by `id`. |
| P1-3 | `services/position_reconstruction.py` `_fetch_fills`: `trades` where `strategy_id` and `is_fill`, `order("timestamp")` | FIFO position reconstruction runs on the OLDEST 1000 fills of an active strategy. | `paginated_select` with `order_by=(("timestamp", False), ("id", False))` (a total order). |
| P1-4 | same file `_fetch_snapshots`: `position_snapshots` by `strategy_id`, `order("snapshot_date")` | Daily snapshots past day 1000 (about 2.7 years) are dropped, oldest kept. | `paginated_select`, `order_by=(("snapshot_date", False),)` plus an `id` tiebreak if the pair is not unique. |
| L-4 (latent, Tier 3) | `routers/match.py`: `allocators_query.order("id").limit(CRON_BATCH_SIZE + 1)` with `CRON_BATCH_SIZE = int(_bounded_env("MATCH_ENGINE_CRON_BATCH_SIZE", 10.0, 1.0, 1000.0))` [VERIFIED: match.py:2934, 3291] | At the default of 10 it is fine. At the knob's own maximum of 1000 the read asks for 1001 and gets 1000, so `has_more = len(_fetched_page) > CRON_BATCH_SIZE` can never be true and the cron batch silently stops advancing. | Lower the clamp's upper bound to 999 (a one-constant fix), or leave the clamp and detect `len == 1000`. |
| L-3 | `services/job_worker.py` `_load_db_fills`: `.limit(50_000)` on `trades` | The reconcile job diffs exchange fills against at most 1000 DB fills and reports phantom discrepancies. | `paginated_select` with a `hard_cap_pages` matching the old 50k ceiling (50 pages) so `PaginatedSelectTruncated` replaces the silent cut. |

**Tier 2:**

| # | Site | Fix |
|---|---|---|
| T2-1 | `app/api/admin/match/allocators/route.ts`: `profiles` by `role in (allocator, both)`, then `match_batches`, `allocator_preferences`, `match_decisions` each `.in(allocator_id, <all allocators>)` | Page `profiles` by `id`; chunk each dependent `.in()` (reuse the `chunk` idiom in `shared-account-partners.ts`) and page each chunk's rows. `match_batches` is retained at 7 per allocator, so 143 allocators already reach 1000 batch rows (7 x 143 = 1001). The dependent lists inherit the roster's unbounded size. |
| T2-2 | `routers/portfolio.py` `_generate_rebalance_drift_alert`: `weight_snapshots` by `portfolio_id`, `order snapshot_date desc` | One row per strategy per day: a 10-strategy portfolio passes 1000 rows in 100 days. The code only needs the latest row per strategy; bound it with `.gte("snapshot_date", <window>)` or page it. |
| T2-3 | `services/equity_reconstruction.py` `_read_cached_prices`: `token_price_history` by symbol/source over `[start, end]`, no ORDER BY | An allocator history longer than 1000 days silently loses prices (and the 1000 kept are unordered). Page with `.order("asof")`. |

**Tier 3** (fan-out or queue growth, not bounded by construction, unlikely near term):
`app/(dashboard)/admin/page.tsx` pending queues (3 chains), `strategies/page.tsx` `contact_requests` by the manager's strategies, `admin/partner-import` `strategies` by up to 500 managers, `discovery/shared-account-partners.ts` `strategy_keys` (chunk 100 x member cap 10 = exactly 1000, no headroom: halve `IN_CHUNK` or page), `queries.ts` `getAllocationEvents` (append-only log, no retention); Python `cron_sync` `portfolio_strategies` by strategy chunk, `match_eval` intros, `okx_archive_fills_chain._read_recent_jobs` (`compute_jobs` over a `COOLDOWN_DAYS` window: a time-driven writer, so it fails the `PS` rule), `job_worker` `portfolio_strategies` by strategy and the `portfolio_alerts` read whose `.in_(portfolio_id, …)` list comes from it; and the Python `CNT` site `_count_alerts` (add `head=True`; it only reads `.count`).

**Total:** 31 chain defects + 1 `CNT` + 6 limit-over-cap = 38 fix sites. The Python Tier 1 table above lists 4 chain defects and 1 limit-over-cap (L-3), which is why it shows 5 rows.

### Named candidates, confirmed one by one

| Candidate | Verdict | Evidence |
|---|---|---|
| `sync-funding` sweep | **defect T1-1** | `from("strategies").select("id, api_keys!inner(exchange, is_active)").eq("api_keys.is_active", true).in("api_keys.exchange", …)`, no bound; response `total_candidates: rows.length`. |
| `reconcile-strategies` sweep | **defect T1-2** | Same shape plus `.gt("api_keys.last_sync_at", cutoff)`. |
| `allocator/scenario/commit` holdings recompute | **closed at HEAD** | The route has no `.from(` chain; it calls `fetchLatestHoldingsPerKey(supabase, user.id, …, { auditEvidence: false })`, whose two row-returning reads (the owner's `api_keys`, and the per-key `allocator_holdings` rows) are each `.limit(HOLDINGS_ROW_CAP)` followed by a `>=` fail-loud check; the remaining per-key reads (latest `asof`, two `audit_log` probes, one `allocator_equity_derived` marker) are `.limit(1)`. `git log -S"HOLDINGS_ROW_CAP"` first hit: `a953d5b5b` (Phase 167.1.2 PR C4). No action; no ledger row (there is no unbounded chain). Fix the TODOS pointer by deleting the entry at ship. |
| `queries.ts` discovery aggregates | **defect T1-5** (5 chains) | Listed above. |
| marketing headline AUM sum | **defect T1-4** | `withPublishedOnly(supabase.from("strategies").select("aum")).not("aum", "is", null)` then `aumRes.data?.reduce(...)`. |
| `cron/cleanup-ack-tokens` deletion count | **defect T1-3** | `.delete().lt("used_at", cutoff).select("token_hash")` then `{ deleted: data?.length ?? 0 }`. |

### `.rpc()` residual (counted, not researched)

TS: 46 literal-name `.rpc()` calls over 37 distinct function names; joining those names against `RETURNS SETOF|TABLE` in `supabase/schema/baseline.sql` by regex gives **14 distinct names that return a set or table** (one name, `get_strategies_missing_fills`, is absent from the baseline). Python: 64 `.rpc()` calls in total (59 with a literal name over 26 distinct names, 3 distinct names set-returning: `claim_compute_jobs`, `claim_compute_jobs_with_priority`, `renew_compute_job_claims`, bounded or not by their `p_limit` argument was not read). `RETURNS TABLE` includes single-row returns, so 14 and 3 are upper bounds. This goes in the census header as "unmeasured residual".

### Census omissions to record in the gate header

- `scripts/` and `*.test.*` (CONTEXT).
- `supabase/functions/notify-admin/index.ts`: scanned at HEAD, contains no `.from()`, `.select()` or `.rpc()` call (0 chains). Named so the omission is a measurement, not an assumption.
- `e2e/`, `tests/`, `tools/` (test and lint-plugin code; `e2e/*.spec.ts` call `.from("…")` against the live client for fixtures).
- Non-Supabase `.select(` (DOM `Selection`, SQL strings).
- `analytics-service/scripts/` is the one open scope question (Open Question 2): 11 sites, 7 of them real operator-tool defects (`_load_keys` probes reading every key on an exchange, `phase35_backfill_enqueue`, `phase12_kill_switch`).

## Architecture Patterns

### System Architecture Diagram

```
 developer change (PR)
        |
        v
 +---------------------------+        +---------------------------------+
 | TS gate (vitest, shards)  |        | Python gate (pytest, `python`)  |
 | scripts/unbounded-select- |        | analytics-service/tests/        |
 | census/scan.ts            |        | test_unbounded_select_census.py |
 |  - TS compiler AST        |        |  - stdlib ast                   |
 |  - per-chain verdict:     |        |  - same verdicts                |
 |    syntax-bounded | PK |  |        +----------------+----------------+
 |    ledgered | limit>cap | |                         |
 |    UNACCOUNTED -> RED     |                         |
 +-------------+-------------+                         |
               |        reads                          |  reads
               v                                       v
        +--------------------------------------------------+
        | scripts/unbounded-select-census/ledger.txt       |
        | layer  file  table  function  ordinal  class  #note |
        +--------------------------------------------------+

 runtime read path after the fixes
 route / server component / worker
        |  build ONE page: filtered select + order(key) + after-cursor or range
        v
 readAllPages (TS)  |  paginated_select (Py)       <- one helper per layer
        |  loop: empty page = end (TS); short page = end (Py, see OQ4)
        |  guards: key strictly increasing, error-as-value, page ceiling
        v
 PostgREST  (max_rows = 1000)  ->  full row set or a NAMED error, never a silent partial
        |
        v
 caller maps error to its existing stable envelope (M-0916)
```

### Recommended Project Structure

```
scripts/unbounded-select-census/
  scan.ts          # MECHANISM only: AST visitors, takes a policy (copy-census precedent)
  policy.ts        # BOUND set, wrapper allowlist, reason classes, the cap (1000), scan scope, exclusions
  ledger.txt       # tracked ledger, both layers, TAB-separated, dated header
  scan.test.ts     # red + green fixtures per arm, planted via scanSource / temp tree; `// @vitest-environment node`
src/__tests__/unbounded-select-census.test.ts   # live-tree assertions against ledger.txt (copy-census.test.ts precedent)
src/lib/read-all-pages.ts (+ .test.ts)          # the one new TS helper, uuid-capable keyset
src/test/helpers/postgrest-pages.ts             # a chain double that honours .range/.gt and a max_rows cap
analytics-service/tests/test_unbounded_select_census.py
```

`scripts/**/*.test.{ts,tsx}` is already an include glob [VERIFIED: vitest.config.ts INCLUDE, `"scripts/**/*.test.{ts,tsx}"`], so `scan.test.ts` is collected with no config edit. A file under `scripts/copy-census/` is not enumerated by `tests/lib/scripts/no-server-only-leak.test.ts` (it lists only top-level `scripts/*.ts` that import `@/`); the scanner imports nothing from the app, so the constraint holds either way. The scanner must stay free of `@/` imports for the same reason `scripts/copy-census/scan.ts` does.

### Pattern 1: one total-order page factory, helper owns the loop

**What:** the caller supplies `fetchPage(after, pageSize)` returning the filtered select ordered by the key; the helper owns termination, ordering checks and the ceiling, and returns error-as-value.
**When to use:** every Tier 1/2 TS site over a uuid-keyed table.
**Why a new helper:** `drainById` is integer-only (verified above). The new helper generalises it to `string | number` keys, drops the natural-key collapse (that exists for the csv delete-then-reinsert pattern and is wrong for a PK read), and adds an optional `maxRows` for the GDPR/audit exports.

```typescript
// Source: generalises src/lib/drain-by-id.ts (keyset on the PK, stop on an EMPTY page,
// strictly increasing keys, error-as-value, page ceiling). Shape proposal, not shipped code.
export type KeyValue = string | number;
export interface ReadAllPagesOptions<Row> {
  label: string;
  keyOf: (row: Row) => KeyValue;
  /** ONE page: filtered select + .order(key, asc) + (after !== null ? .gt(key, after) : nothing) + .limit(pageSize) */
  fetchPage: (after: KeyValue | null, pageSize: number) => PromiseLike<{ data: Row[] | null; error: unknown }>;
  pageSize?: number;   // default 1000
  maxPages?: number;   // default 100
  maxRows?: number;    // exports: stop after more than maxRows and report truncated
}
export type ReadAllPagesResult<Row> =
  | { data: Row[]; error: null; truncated: boolean }
  | { data: null; error: { message: string; cause?: unknown } };
```

uuid keyset is sound because `.gt("id", <uuid>)` with `.order("id")` compares in PostgreSQL's uuid order, which for canonical lowercase text equals JS string order (`[ASSUMED]`: reasoning from the canonical form, not probed; the helper should assert strict increase on the JS side and fail loud if the server disagrees, exactly as `drainById` does).

### Pattern 2: the cron sweep, preserving envelope and semantics

```typescript
// Source: src/app/api/cron/sync-funding/route.ts (current envelope) + the helper above. Sketch.
const read = await readAllPages<{ id: string; api_keys: unknown }>({
  label: "cron/sync-funding strategies",
  keyOf: (r) => r.id,
  fetchPage: (after, n) => {
    let q = admin
      .from("strategies")
      .select("id, api_keys!inner(exchange, is_active)")
      .eq("api_keys.is_active", true)
      .in("api_keys.exchange", Array.from(PERP_EXCHANGES));
    // order of the page builder `drain-by-id.ts` documents: filters, `.gt("id", after)`, then `.order(...)`, `.limit(n)`
    if (after !== null) q = q.gt("id", after as string);
    return q.order("id", { ascending: true }).limit(n);
  },
});
if (read.error) {
  console.error("[cron/sync-funding] strategy fetch failed:", read.error);
  return NextResponse.json({ error: "strategy_fetch_failed" }, { status: 500 }); // M-0916, same code as today
}
const rows = read.data;            // `total_candidates: rows.length` is now the drained total
```

- A page that fails mid-drain returns `{ data: null, error }`, never the pages read so far: the route returns the same `strategy_fetch_failed` 500 as a first-page failure. A half-drained sweep must not enqueue a prefix and report success.
- Reaching `maxPages` is an error by construction, so a runaway catalogue fails loud instead of silently enqueuing the first 100,000.
- The empty-set branch (`rows.length === 0`) and the envelope keys (`enqueued`, `failed`, `total_candidates`, `errors`, `errors_total`) are untouched. `SyncFundingResponse` is exported and unchanged.
- `Promise.allSettled(rows.map(rpc))` fires every enqueue at once; with more than 1000 rows that is an unbounded concurrent fan-out. Behaviour is unchanged by this phase (out of scope), but flag it to the planner: the drained total can now exceed what one invocation did before.

### Pattern 3: the deletion count

```typescript
// Source: src/app/api/cron/cleanup-ack-tokens/route.ts (today: .delete().lt(...).select("token_hash"), deleted = data?.length ?? 0).
// postgrest-js 2.118.0: delete({ count }) sets `Prefer: count=<count>` [VERIFIED: node_modules/@supabase/postgrest-js/dist/index.cjs:3573-3586 `delete({ count } = {})` with `if (count) headers.append("Prefer", `count=${count}`);`, and index.d.cts `delete({ count }?: { count?: 'exact' | 'planned' | 'estimated' | (string & {}) })`].
const { count, error } = await admin
  .from("used_ack_tokens")
  .delete({ count: "exact" })
  .lt("used_at", cutoff);
if (error) { /* existing 500 path */ }
return NextResponse.json({ deleted: count });   // fail loud: if count === null, return a stable-code 500, never `?? 0`
```

Without `.select()` the response has no body (`data: null`) and `count` is parsed from the `Content-Range` header (postgrest-js matches `/count=(exact|planned|estimated)/` on the request's Prefer header and splits the response's `content-range` header on `/`, index.cjs:494-495). That PostgREST returns `Content-Range: */N` for a DELETE with `count=exact` is **not stated on the PostgREST pages fetched this session** (the Tables-and-Views, Preferences and Counting pages are silent on mutations); treat it as `[ASSUMED]` and prove it on the local-stack lane (Open Question 8). Do not write `deleted: count ?? 0`: that is the silent-zero shape the phase exists to remove.

The existing test mock cannot serve this: its chain ends at `.select(cols)` returning the response, and arm 4 asserts the body count `{deleted: N}` "from .select('token_hash')". Both change.

### Anti-Patterns to Avoid
- **Stopping on a short page when the server cap may be below the page size.** `drain-by-id.test.ts` has a test for exactly this ("does not stop on a short page when the server cap is below the page size"). The sweeps decision (stop on empty) follows from it; see Open Question 4 for why `paginated_select` does not.
- **A chain test double that returns the seeded rows on every call.** With an empty-page stop, such a double loops to the ceiling and reports a truncation error, and with any stop rule it cannot go RED on truncation. Every touched site's test needs a page-aware double (Test doubles, below).
- **`.in(fk, list)` treated as bounded.** See the `.in()` stage.
- **Relying on a `.limit(N)` comment.** A comment that says "hard ceiling of N" over an `N > 1000` limit is the defect (`audit-log/export`).
- **Cutting `.limit()` to 1000 and calling it fixed.** `limit == 1000` without a `>=` check hides truncation at exactly the cap; `alert-digest` is the accepted precedent only because it warns on `rows.length === ALERT_FETCH_LIMIT`.

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| Python paging | a per-site `while`/`range` loop | `paginated_select` | Already types, orders, ceilings and raises `PaginatedSelectTruncated`; used in `match.py`, `exchange.py`, `job_worker.py`, `analytics_runner.py`. |
| TS paging | per-site loops (three exist) | ONE new `readAllPages` | The decision forbids per-site loops; `drainById` cannot serve uuid. |
| IN-list URL overflow | manual `slice` loops | `chunked_in_query` (Py), the `chunk` idiom (TS) | Reports coverage gaps. |
| The gate | a regex `grep` for `.select(` | AST scanners | Regex cannot see chains built across variables, wrapper calls or `.not_` properties, and matches comments. Precedents: `scripts/copy-census/scan.ts`, `test_benchmark_since_census.py`. |
| Fake PostgREST | a one-off mock per test | `tests/fake_postgrest.py` `FakeDb` (Py), a new shared TS double | `FakeDb` already enforces `max_rows`, ranges and records reads. |

**Key insight:** the failure is silent by design (HTTP 200, `error: null`), so the only reliable controls are (a) a gate that fails on the shape and (b) tests whose fake server has the cap. Behaviour tests with an unconstrained mock pass on truncated code.

## Runtime State Inventory

Not a rename/refactor/migration phase. No runtime state carries a renamed string. Omitted per the template (the only persisted artifact is the new ledger file, which is greenfield).

## Common Pitfalls

### Pitfall 1: the legacy chain mocks break (and some would loop)
**What goes wrong:** `sync-funding/route.test.ts` mocks `from().select().eq().in()` with `in` returning the Promise; `reconcile-strategies/route.test.ts` mocks `…in().gt()` terminal; `queries.percentiles.test.ts` mocks `select/eq/then` on a thenable chain; `(marketing)/page.stat-errors.test.tsx` mocks `select/eq/not/then`; `cleanup-ack-tokens/route.test.ts` ends at `.select`. A paged read adds `.order(...)`, `.limit/.range(...)`, `.gt(...)` that these mocks do not have (TypeError), and a thenable chain that ignores them returns the same data for every page.
**How to avoid:** write the page-aware TS double once (`src/test/helpers/postgrest-pages.ts`: honours `.range`, `.gt`, `.order`, `.limit`, applies a configurable `maxRows`, records calls) and migrate the touched suites to it. Files whose mocks must change (from grep this session): the three cron route tests, `src/lib/queries.percentiles.test.ts`, `queries.percentile-columns.test.ts`, `queries.anon-read-errors.test.ts`, `queries.figure-record-report.test.ts`, `queries.native-unit-ranking.test.ts`, `src/app/(marketing)/page.stat-errors.test.tsx` and `page.signed-in.test.tsx`, and the browse/discovery/strategies page tests that import the four `queries.ts` functions through module mocks (those mock `queries` itself and are unaffected). The planner should run `grep -rl "getPercentiles\|getOwnRowPercentiles\|getPopulatedCategorySlugs\|getStrategiesByCategory" src --include='*.test.ts*'` and classify each as "mocks the supabase client" (changes) or "mocks `@/lib/queries`" (unchanged).
**Warning signs:** a green suite whose double returns the same `data` regardless of `.range`.

### Pitfall 2: offset pages under concurrent writes
**What goes wrong:** `.range()` pages skip or repeat a row when rows are inserted or deleted between pages; `drain-by-id.ts` documents this. **How to avoid:** use the keyset helper for the sweeps and the catalogue reads (strategies are inserted and archived continuously). Offset paging is acceptable only for point-in-time exports (GDPR, audit CSV) where the order column plus `id` is a total order, and `paginated_select` (offset) is the accepted Python tool because the repo decided to reuse it.

### Pitfall 3: bounding the IN-list is not bounding the result
**What goes wrong:** `cron_sync` loads `portfolio_strategies` per strategy chunk of 50 (`_CRON_IN_LIST_PAGE_SIZE = 50` [VERIFIED: routers/cron.py:129]); a strategy held by 25 portfolios makes one chunk return over 1000 rows. `chunked_in_query` has the same property. **How to avoid:** a fan-out `.in()` closure must itself page (`paginated_select` inside the closure; `chunked_in_query` already propagates `PaginatedSelectTruncated` unchanged).

### Pitfall 4: ascending order keeps the wrong end
**What goes wrong:** `_fetch_fills` and `_fetch_snapshots` order ascending, so a cap keeps the OLDEST rows and the result looks complete and plausible (positions open and close consistently on old data). **How to avoid:** page, never cap; if a bounded "latest N" is the intent, order descending and say so.

### Pitfall 5: the pagination changes who is "total" in a cron envelope
**What goes wrong:** `total_candidates` and `enqueued + failed` must still add up; `sync-funding` has a test for the H-1091 null-data case. **How to avoid:** derive `rows` once from the helper and keep every downstream expression on `rows`; do not report a page length.

### Pitfall 6: M-0916 stable codes on touched routes
`reconcile-strategies` returns `{ error: fetchError.message }` and `cleanup-ack-tokens` returns `{ error: error.message }`: raw PostgREST messages, against "stable codes on every touched route". Changing `reconcile-strategies` is safe (its test asserts only `status 500`). Changing `cleanup-ack-tokens` breaks its arm 5, which pins "500 with the supabase `error.message`". Open Question 5.

### Pitfall 7: a limit-over-cap gate arm needs constants resolved
`.limit(EXPORT_PER_TABLE_ROW_CAP + 1)` is invisible to a literal-only detector. The scanner needs a project-wide first pass collecting `export const NAME = <numeric literal>` (`50_000` parses with `Number(text.replace(/_/g, ""))`), resolving `Identifier`, `Identifier + n` and `Identifier - n`, and treating an unresolvable argument as a finding to be ledgered, not as bounded. Measured: 11 `limit`/`range` sites are at or above 1000 after resolution (6 equal exactly 1000 and either detect it or are page sizes; 5 exceed it: the audit-log export and the four GDPR reads), and 10 are unresolvable. Resolved by reading each, none exceeds 1000: `admin/compute-jobs` and `portfolio-alerts` clamp their request limit to 200 (`Math.min(…, 200)`, `MAX_PAGE_SIZE = 200`); `admin/users` uses `USER_APP_ROLES_LIMIT = 500` with an `atRoleLimit` check; three are page sizes of exactly 1000 inside keyset or range loops (`HOLDING_COMPARE_PAGE_SIZE`, `HOLDINGS_PAGE_SIZE`, `PAGE`); two are `pageSize` variables in keyset loops (`SyncPreviewStep`, `queries.ts` csv page); two are non-Supabase `.limit(identifier)` calls (the rate limiter and the resilient-fetch breaker) that a chain filter rooted at `.from` excludes. The Python side has one more: the `CRON_BATCH_SIZE + 1` read above (L-4).

## Code Examples

### The TS scanner predicate, stated in full (the gate must implement exactly this)

```typescript
// Source: reference implementation of the census run for this research (TypeScript compiler API,
// ts.createSourceFile only, no Program). Condensed.
const BOUND = new Set(["limit", "range", "single", "maybeSingle"]);   // `csv` is NOT in the locked list
const WRAPPERS = new Set(["withPublishedOnly", "withPublishedOrOwner"]); // allowlist, never /^with[A-Z]/

// 1. find every CallExpression whose callee is `<expr>.from(<arg0>)`.
// 2. walk UP while parent is PropertyAccess(expr === cur) whose parent is a Call with callee === that
//    access: collect {name, args}. That is the chain.
// 3. if the chain's top is arg0 of a call to a WRAPPERS member, continue the chain from the wrapper call.
// 4. if the (wrapped) chain is the initializer of `const q = ...` or the RHS of `q = ...`, follow `q`
//    through the enclosing function: every `q.m1().m2()` adds methods; if that result is assigned to
//    another identifier, follow it too (worklist). A `q` that is returned or passed on is `escapes`.
// 5. it is a candidate iff the merged methods include `select`.
// 6. verdict: syntax-bounded iff methods ∩ BOUND ≠ ∅ OR select's 2nd arg matches /head\s*:\s*true/;
//    else pk-bounded iff some `.eq("id", …)` (first arg a string literal "id"); else UNBOUNDED.
// 7. key = (file, table, enclosingFunction, ordinal).
//    table: string literal, else `<dynamic:ARG>`.
//    enclosingFunction: nearest FunctionDeclaration/MethodDeclaration name; else the name of the nearest
//      VariableDeclaration whose initializer is function-valued (`const f = () =>`, or
//      `export const GET = wrap(async () => …)`). Measured: this leaves 0 `<module>` keys over the 104.
//      A VariableDeclaration with a non-function initializer must NOT name the site (`const query = cond ? …`).
//    ordinal: 1-based by source position within (file, table, function).
// 8. limit-over-cap arm (separate verdict, any chain rooted at `.from`): evalNum(limit arg | range 2nd arg)
//    > 1000 → LIMIT_OVER_CAP; == 1000 → needs a `>=`/`===` reach check or is a page size (ledger class
//    `limit-detects-cap` / `page-size`); unresolvable → UNRESOLVED (ledgered, never silently bounded).
```

### The Python scanner predicate

```python
# Source: reference implementation of the Python census run for this research (stdlib ast). Condensed.
BOUND = {"limit", "range", "single", "maybe_single"}      # `csv` not locked
PAGINATORS = {"paginated_select"}                         # builder passed as ARG 0 counts as bounded

# 1. ast.Call with func Attribute attr in {"table", "from_"} and first arg ast.Constant (table name)
#    or ast.Name (module constant, recorded as "<NAME>").
# 2. chain_up: while parent is Attribute whose parent is a Call with func is that Attribute, append
#    (attr, call). STEP OVER `.not_` (an Attribute that is not called): `.not_.in_(...)` is a property.
# 3. if the chain top is arg 0 of a call to a PAGINATORS member -> bounded ("paginated_select").
# 4. if the top is the value of `x = ...`/`x: T = ...` follow `x` within the enclosing function;
#    merge methods of every Load of `x`; a Load that is arg 0 of paginated_select bounds it.
# 5. candidate iff "select" in methods; head bound = select(..., head=True) literal True keyword.
# 6. key = (file relative to repo, table, enclosing def name, ordinal by (lineno, col_offset)).
#    NOTE: ordinals by `ast.walk` order are not source order; sort by position.
# 7. limit-over-cap: `.limit(<int literal or same-module int const>)` > 1000.
```

Scan scope for Python: `analytics-service/**/*.py` minus `tests/`, `.venv`, `venv`, `__pycache__`, `node_modules`. `tests/_scan_helpers.py::_py_scan_files()` is NOT the right file list: it covers `main_worker.py`, `main.py` and `services/`, `routers/`, `scripts/` only, so it misses `models/`, `sentry_init.py` and `main_worker_healthz.py`, and it includes `scripts/`. Write the gate's own walk, with a vacuity fence (files scanned and chains found above a floor).

### The ledger (one file, both layers)

Precedent: `scripts/lint-migration-data-dependence-baseline.txt` and `parseBaseline`: TAB-separated, `#` comment lines, an `ENTRY_COUNT` pin, malformed lines reported with line number. Recommended row:

```
ts<TAB>app/api/keys/feeds/route.ts<TAB>strategy_keys<TAB>GET<TAB>1<TAB>PS<TAB># one owner's keys x composite members, no time writer
py<TAB>routers/match.py<TAB>strategy_analytics<TAB>_load_candidate_universe<TAB>1<TAB>IN<TAB># chunked_in_query, chunk 200
```

The header must say, per CONTEXT: not shrink-only; a new row carries a reviewed reason in its PR diff; never use it to excuse a growth-table read. Unlike the migration ledger, do NOT make `ENTRY_COUNT` a ratchet (the ledger may grow); record it and assert it equals the row count, so a silent bulk deletion of rows is still a red.

## Gate design

### How each gate runs

- **TS:** `scripts/unbounded-select-census/scan.test.ts` (fixtures, `// @vitest-environment node` as `scripts/copy-census/scan.test.ts` does) and `src/__tests__/unbounded-select-census.test.ts` (live tree vs ledger). Both collected by the existing `INCLUDE` globs (`src/**/*.test.{ts,tsx}`, `scripts/**/*.test.{ts,tsx}`) and therefore run in the two `frontend-test` shards (`npx vitest run --shard=${{ matrix.shard }}/2`) that the `frontend` aggregator gates. No `ci.yml`, `vitest.config.ts` or `vitest.node-env.ts` edit is needed if the environment is set by the pragma. (`NODE_ENV_TEST_FILES` is the alternative; no test enumerates that list, but `ci.yml` hashes it into the vitest cache key.) Measured runtime of the scan: about 1 s for 768 files (parse only).
- **Python:** `analytics-service/tests/test_unbounded_select_census.py` runs inside the existing `python` job (`pytest -n auto --dist loadgroup --cov=services --cov=routers --cov=main_worker --cov-report=term-missing --cov-fail-under=80`, [VERIFIED: ci.yml:4881]); run locally from `analytics-service/` only. `tests/` is not under mypy (`mypy --strict … services/ routers/ models/ main.py …`), but every fix in `services/` and `routers/` is.
- It reads the shared ledger through `tests._scan_helpers._repo_root()`.

### What the gate can and cannot see (state it in the scanner header)

Sees: chains rooted at `.from("lit")` / `.table("lit")` / a named constant, through the two wrappers, builder variables within one function, `paginated_select(arg0)`. Cannot see: a builder passed into a helper in another function or module (`escapes`), a client wrapped in a project helper that hides `.from`, `.rpc()` set returns, raw `fetch` to PostgREST, `limit` bounds supplied by a variable the resolver cannot evaluate (these surface as UNRESOLVED), and whether a `.limit(1000)` has a reach check (it can check only that the site is ledgered as `limit-detects-cap`).

### Gate arms and how PROOF-01 neuters each (cp backup, cmp restore, named RED)

Every arm below is demonstrated on the REAL scanner over the REAL tree, not only on fixtures; the neuter edit, command, RED line and GREEN line go into the plan SUMMARY verbatim.

| Arm | Fails when | Neuter (edit a byte-backed-up copy, then `cp` back + `cmp`) | Expected RED names |
|---|---|---|---|
| A1 unaccounted site | an unbounded chain has no ledger row | delete one real ledger row | the file, table, function#ordinal and the three remedies |
| A2 stale row | a ledger row matches no site | append a row for a non-existent function | `STALE <row>` |
| A3 unknown class | a row's class is not in `policy.ts` | rename one class token | `UNKNOWN CLASS` and the row |
| A4 syntax-accept arms | a BOUND method stops being accepted | remove `range` from `BOUND` | the `shared-account-partners` / `admin/compute-jobs` chains turn RED |
| A5 wrapper arm | the allowlist stops following `withPublished*` | empty `WRAPPERS` | `strategies/browse` and the factsheet reads turn RED |
| A6 limit-over-cap | a resolved limit/range bound above 1000 | lower the threshold, or restore `limit(10000)` in a backed-up copy of the audit-log route | `audit-log/export` named with the resolved value |
| A7 vacuity fence | the scan saw too little | point the scan root at an empty directory | `scanned N files, floor M` |
| A8 malformed ledger | a row has the wrong field count | drop a TAB | the line number |
| Python arms | mirror A1-A3, A6, A7 plus the `paginated_select` arg-0 acceptance and the `.not_` step-over | remove `paginated_select` from `PAGINATORS`; remove the `.not_` handling | `routers/portfolio.py` optimizer/bridge `strategies` reads turn RED when `.not_` is dropped |

For the FIXES (separate from the gate), PROOF-01 means: the behaviour test with a `maxRows: 1000` double goes RED on the pre-fix file. Procedure: `cp` the fixed file to a backup, put the pre-fix content back (`git show HEAD:<path>` into the file; never `git checkout`/`restore`/`stash`), run the test, record the RED line, `cp` back, `cmp`, run again for GREEN.

### Other censuses and enumerations the new files move

Searched this session: no test enumerates `src/__tests__/*` or `scripts/*` to assert a count (`tests/lib/scripts/no-server-only-leak.test.ts` lists top-level `scripts/*.ts` that import `@/`, none affected; `critical-regressions.test.ts` is VERSION/package.json parity). `vitest.config.ts` coverage excludes `scripts/**` and `tests/**`, so a scanner adds no coverage denominator. `knip` is a non-blocking report (`ci.yml` job `knip`, `|| true`); declare the scanner entry in `knip.json` only if the noise matters. Adding the new `src/lib/read-all-pages.ts` DOES enter the coverage denominator (thresholds in `vitest.config.ts`: lines 82, functions 74, branches 72, statements 80), so it needs its own tests; the helper is small and fully covered by its test.

### Source-reading pins over the files being changed (run before and after every fix)

The new files move no census, but the FIXES edit files that other tests read as text. Found by listing the 322 test files that call `readFileSync`/`readdirSync` and grepping them for each defect file. None of these forbids a paged read; each pins something a careless edit would move:

| Pin (test file) | What it reads | Constraint on the fix |
|---|---|---|
| `src/lib/sec-005-api-keys-projection.test.ts` | scans sources for the forbidden api_keys embed; names the two live safe call sites as `api_keys!inner(exchange, is_active)` and `api_keys!inner(exchange, is_active, last_sync_at)` | Keep the sweep select strings byte-stable inside the page factory. |
| `src/lib/anon-strategies-projection.test.ts` | the `.select(` that follows `.from("strategies")` inside `getStrategiesByCategory` and `getFactsheetDetail` must contain `STRATEGY_PUBLIC_COLUMNS`, not `*`, not `api_key_id`; the landing page's strategies count selects `"id"`; every anon-route `from("strategies")` select is scanned; "a function, `.from(\"strategies\")` or `.select(` that cannot be found FAILS" | Moving `getStrategiesByCategory`'s chain into a page-factory closure keeps `.from("strategies")` then `.select(` in the same function body, but re-run it. The new marketing `aum` read must keep a literal `select("aum")` after `from("strategies")`. |
| `src/__tests__/phase-149-my-strategies-parity.test.ts` | `getStrategiesByCategory`'s body still routes through `withPublishedOnly(`; `getPercentiles` keeps `categorySlug?: string`; the `/my-strategies` page calls `getOwnRowPercentiles(` and its stripped source has no `getPercentiles(` token; "single scoring core" for the two | Keep the function names, signatures and the `withPublishedOnly(` call; page INSIDE them. |
| `src/__tests__/api-key-id-owner-read-pin.test.ts` | for named sites (`getMyStrategies`, the owner list on `/strategies`, the strategy edit page, the compare page) the `.select(` chained DIRECTLY to `.from("strategies")` and its literal argument | Do not touch those four reads (they are `PS`/`IN`, not defects). |
| `src/lib/queries.percentile-columns.test.ts` | exact-set byte pin: `getPercentiles` (both branches) and `getOwnRowPercentiles` project exactly the seven KPI columns, in order (Phase 159 D-03) | The page factory must pass the same `percentileSelect()` string; the mock must record it per page, not once. |
| `src/__tests__/computed-at-reader-census.test.ts` | per-file token counts, e.g. `"src/app/api/admin/match/allocators/route.ts::computed_at": { count: 9, … }`, `"src/lib/queries.ts::computed_at": { count: 21, … }`, `"src/lib/queries.ts::strategy_analytics(*)": { count: 1, … }` | A page factory that rewrites or duplicates a select string or an `.order("computed_at", …)` moves a count and reddens this census. Keep the select text unchanged and do not add `computed_at` tokens in `queries.ts` or the admin route. |
| `src/__tests__/public-truth-census.test.tsx`, `src/__tests__/no-store-coverage.test.ts` | the marketing page (`public-truth-census`) and the route list including `admin/match/allocators/route.ts` (`no-store-coverage`) | Behaviour-level; keep the `NO_STORE` headers and the rendered stats strings. |
| `src/__tests__/gdpr-export*.test.ts` (4 files), `src/app/api/me/audit-log/export/route.test.ts` | the GDPR bundle behaviour and the audit-log export | Their mocks must learn paged reads (Pitfall 1); `gdpr-export-coverage-hook` reads the manifest, not the fetch path. |
| lint rule `no-raw-published-predicate` (`tools/eslint-plugin-quantalyze`, named in a comment in `scenario-share/[token]/page.tsx`) | a raw `.eq("status","published")` | Page factories must keep calling `withPublishedOnly(...)`; never inline the predicate. |

`src/__tests__/strategies-guard-coverage.test.ts` was opened as a candidate and is unrelated: it pins `requireRolePage` guards on `(dashboard)/strategies` layouts, not select shapes. Planner action: run `grep -rl "readFileSync" src tests scripts --include='*.test.ts*' | xargs grep -l "<each defect file's basename>"` once more at plan time, because the census is dated.

## Test doubles and PROOF-01

| Site | Existing double | Must change | Notes |
|---|---|---|---|
| `sync-funding` | `select→eq→in→Promise` | yes | add `order/limit/gt`; `H-1091`, `M-0916`, `allSettled` arms keep their asserts |
| `reconcile-strategies` | `select→eq→in→gt→Promise` | yes | asserts status 500 only (safe to move to a stable code) |
| `cleanup-ack-tokens` | `delete→lt→select(cols)→Promise` | yes | arm 4 asserts the count from `.select('token_hash')`, arm 5 pins the raw message |
| `queries.*` percentile / anon-read-error / figure-record suites | thenable `select/eq` chain | yes | seeded rows returned for every call, so an empty-page stop would hit the ceiling |
| `(marketing)/page.stat-errors.test.tsx` | `select/eq/not/then`, three result kinds | yes | the `aum` arm needs `.order().range()`; the count arms stay |
| Python `_fetch_fills` and `_fetch_snapshots` (`position_reconstruction.py`) | `tests/test_position_reconstruction.py`: `_make_mock_supabase` hand-wires `trades.select().eq().eq().order().execute().data = fills` on `MagicMock`; the snapshot variant (docstring "Mock supabase whose position_snapshots select chain returns `snapshots`") wires its own | yes | `paginated_select` appends `.range(start, end)` after `.order(...)`; an unwired `MagicMock.range()` returns a fresh MagicMock whose `.execute().data` is a MagicMock, so `len(chunk)` raises. Either wire `order().range().execute()` per page or migrate to `FakeDb`. |
| Python `cron_sync` (`api_keys`, strategy-cursor, portfolio reads) | `tests/test_cron_router.py` (MagicMock + `_wire_allocator_holdings_empty`), `tests/test_cron_sync_timeout_budget.py`, `tests/test_key_mode_linked_strategy_recompute.py`, `tests/test_routers_audit_2026_05_17.py` | yes, check each | `FakeQuery` implements only `select, eq, in_, gte, order, limit, range, maybe_single, execute`. The `cron_sync` key read uses `.is_("disconnected_at", "null")`; `is_`, `gt`, `lt`, `lte`, `neq`, `not_`, `like` are NOT implemented, so `FakeDb` must be extended before it can serve `cron_sync`, `_load_candidate_universe` (`.eq("status")`, `.eq("is_example")` are fine) or `_load_db_fills` (`.gte`, fine). |
| Python `_load_candidate_universe` | `tests/test_match_load_candidate_universe_warning.py` (MagicMock chain returning `[strategy]`), plus `FakeDb`-based `tests/test_match_router_asset_class.py`, `test_match_holding_returns.py`, `test_match_router.py` | the MagicMock one | the `FakeDb` suites already page correctly once `paginated_select` is used (they exercise `range`). |
| Python `_load_db_fills` | `tests/test_job_worker_reconcile_audit.py` (`ctx.supabase = MagicMock()`), `tests/test_job_worker.py`, `tests/test_bybit_reconcile.py` | yes | same `MagicMock` `range` problem; assert `FakeDb(max_rows=1000)` returns more than 1000 fills after the fix. |

There is no shared TS equivalent of `FakeDb` today. `src/lib/drain-by-id.test.ts` embeds a local `Server` double with `cap`; `portfolio-exposure.test.ts` embeds a chain double with `range`. Prescribe `src/test/helpers/postgrest-pages.ts` (a thenable chain honouring `.order`, `.range`, `.gt`, `.limit`, `.eq`, `.in`, `maxRows`, with a call log). A double that returns whatever is seeded cannot go RED on truncation, so PROOF-01's RED on pre-fix code needs the `maxRows` cap to be live in the double. The local-stack lane (`vitest.local-stack.config.ts`, real PostgREST with `max_rows = 1000` [VERIFIED: supabase/config.toml:18 `max_rows = 1000`]) is the alternative and the right place for one end-to-end proof of `delete({ count })`.

## State of the Art

| Old Approach | Current Approach | When Changed | Impact |
|--------------|------------------|--------------|--------|
| `.limit(N)` as "all rows up to N" | explicit pagination, or `.limit(cap)` + `>=` detection | repo precedents Phase 167.1.2 (`drain-by-id`, `HOLDINGS_ROW_CAP`), `paginated_select` | `.limit(N > 1000)` is silently 1000 |
| RETURNING body length as a delete count | `Prefer: count=exact` on the DELETE | this phase | body is capped, header count is not (`[ASSUMED]` pending the lane proof) |

**Deprecated/outdated:** the TODOS "7 remaining sites" figure and the `allocator/scenario/commit` pointer in it.

## Assumptions Log

| # | Claim | Section | Risk if Wrong |
|---|-------|---------|---------------|
| A1 | The five added reason classes (`PS`, `UIS`, `WC`, `RET`, `OP`) are acceptable as ledgered classes. 79 of the 137 bounded sites depend on them. | Classification result | If rejected, 79 sites need an explicit capped limit each, a much larger plan. |
| A2 | No per-user cap on portfolios, keys or favourites exists. (A grep for caps found none; an absence.) | Classification result | If one exists, `PS` rows can cite it as a stronger class. |
| A3 | PostgREST returns `Content-Range: */N` for `DELETE` with `Prefer: count=exact`, and the DELETE itself is not row-capped. | Pattern 3, T1-3 | The count fix reports null/zero; mitigated by the lane proof and the fail-loud null check. |
| A4 | Lowercase-canonical uuid string order equals PostgreSQL uuid order, so a JS strict-increase check on `id` cursors holds. | Pattern 1 | The helper would fail loud on every uuid read; caught by the first lane run. |
| A5 | `admin/usage` heatmap list, the eval `missed` list, and `profiles.email` uniqueness are bounded or unique as the `IN` rows assume. | TS #10, #33-35 | Three `IN` rows would be defects instead. |
| A6 | Strategies, trades and snapshots will exceed 1000 rows per strategy / platform over time; no row count was queried (no DB access). | Defect list | Severity ordering changes, the defect classification does not (CONTEXT defines a defect by growth). |
| A7 | `match_candidates` per batch is bounded at 80 (`TOP_N_CANDIDATES` + `TOP_N_EXCLUDED`). Read from `match_engine.py:185-187`; whether every persistence path honours both caps was not traced. | TS #68, Py #69 | The `WC` rows would be defects. |
| A8 | The `.rpc()` counts use a regex join against `baseline.sql`; both set-returning counts are upper bounds. | `.rpc()` residual | Header figure only. |

## Scope notes the planner needs verbatim

- **No defect site needs a migration.** Every fix above is application code (paged reads, a `count` option, a `head=True` keyword, a clamp constant). CONTEXT asks research to stop and report if a site could not be fixed without one: none is in that position. The marketing AUM sum and the discovery aggregates are slower than an RPC but not impossible, and the RPC stays a deferred idea.
- **Not run in this research** (so nothing here rests on them): the `gsd_run query research-plan` / `research-store` seams, the `classify-confidence` tiers and the knowledge-graph step (`graphify`) were not invoked, because every finding is a first-party codebase measurement or a read of the installed `node_modules`. Confidence tags in this file are the manual `[VERIFIED]` / `[CITED]` / `[ASSUMED]` ones, not seam-derived tiers. No database was queried, no `npm view` or `package-legitimacy` check was run (no package is added), and PostgREST mutation-count behaviour was neither probed nor found in its documentation.
- **Dates:** every count above is bound to HEAD `3c0a3cb34` on 2026-12-07 and will drift; the gate re-derives them.

## Open Questions (RESOLVED)

All eight are resolved in `277-CONTEXT.md` § "Plan-time resolutions of the research's open questions (2026-12-07, phase agent; no founder ruling is named for any of these)", as OQ1 to OQ8 in this numbering. The questions and recommendations below are kept as the research record; each RESOLVED line states the ruling CONTEXT records.

1. **Confirm the five judged reason classes (`PS`, `UIS`, `WC`, `RET`, `OP`)?**
   - Known: CONTEXT's closed set covers 58 of the 137 bounded sites; the other 79 are owner- or parent-scoped, index-bounded, writer-capped, retention-bounded or singleton rows.
   - Unclear: whether a founder reads "bounded by construction" to include human-rate parent-scoped sets.
   - Recommendation: accept them, with `PS` defined as in this file and refused for any table that has a time-driven writer.
   - RESOLVED (CONTEXT OQ1): accepted. The closed set is widened by the five judged classes, each ledger row carries its own note, and the ledger header states that `PS` means bounded by human usage, not by a schema cap.
2. **`analytics-service/scripts/`: in or out?** CONTEXT names `analytics-service/**/*.py` minus `tests/` and also says `scripts/` (operator tools) are out. CONTEXT's 91 was measured WITH `analytics-service/scripts/` (11 chains, 7 of them real defects: probes reading every key on an exchange, `phase35_backfill_enqueue`, `phase12_kill_switch`).
   - Recommendation: exclude, with the same header reason as the root `scripts/`, and name the directory and its 11 sites in the header. Including them adds 7 pagination fixes in code that is run by hand, with no CI coverage.
   - RESOLVED (CONTEXT OQ2): out of the census, with the same reason as the root `scripts/`; the gate header names the directory and its chain count.
3. **Scope of the limit-over-cap class.** CONTEXT auto-accepts `.limit` in the gate yet demands cap detection at or above 1000. Recommendation: add the `limit-over-cap` arm and fix the 6 sites. This is also the only way the gate stops accepting what DEBT-04 names.
   - RESOLVED (CONTEXT OQ3): the gate gains the `limit-over-cap` arm, and all six sites are fixed so their truncation flags become true.
4. **Short page versus empty page.** CONTEXT locks "stop on an empty page, never on a short one" for the sweeps and also says reuse `paginated_select`, which stops on a short page (`if len(chunk) < page_size: return rows`). Recommendation: the new TS helper stops on an empty page as decided; `paginated_select` stays unchanged and its short-page stop is accepted because hosted `max_rows` equals 1000 (`[CITED: src/lib/drain-by-id.ts module docblock, "1000 on the hosted project"]`) and the default `page_size` is 1000. A server cap below 1000 would make Python pages short and truncate; say so in the Python gate header rather than blending the two rules.
   - RESOLVED (CONTEXT OQ4): the new TS helper stops on an empty page; `paginated_select` stays unchanged, its short-page stop is accepted, and the Python gate header says why.
5. **Stable codes on `reconcile-strategies` and `cleanup-ack-tokens`.** Both return raw `error.message` today. Recommendation: move both to stable codes (`strategy_fetch_failed` already exists for sync-funding; add one for cleanup) and update the one test arm that pins the raw cleanup message. This is a small scope expansion justified by "keep M-0916 on every touched route".
   - RESOLVED (CONTEXT OQ5): both touched cron routes return stable codes (M-0916), and the one test arm that pins the raw message is updated.
6. **Tier 3 and the admin queues.** Fix all 31, or ledger the Tier 3 sites under a named class? Recommendation: fix Tier 1 and 2 (this phase's value), and decide Tier 3 per site at plan time: `shared-account-partners` (one constant), `_count_alerts` (one keyword) and `getAllocationEvents` are cheap; the three admin pending queues can take the helper uniformly.
   - RESOLVED (CONTEXT OQ6): every defect site is fixed (Tiers 1 to 3, the `CNT` site and the six limit-over-cap sites); defects are fixed, not ledgered.
7. **Marketing page cost.** The AUM sum becomes one request per 1000 strategies on every anonymous view of `/`. Recommendation: acceptable now (one request below 1000 strategies); a later phase replaces it with an RPC (CONTEXT's deferred idea).
   - RESOLVED (CONTEXT OQ7): one request per 1000 strategies is accepted; the RPC stays deferred.
8. **Prove `delete({ count: "exact" })` on the local-stack lane,** or accept `[ASSUMED]` and ship the fail-loud null check. Recommendation: one lane test; no PROD/TEST access.
   - RESOLVED (CONTEXT OQ8): `delete({ count: "exact" })` ships with a fail-loud null check, and a live-database proof is added if an existing live-db lane can carry it without new infrastructure.

## Environment Availability

| Dependency | Required By | Available | Version | Fallback |
|------------|------------|-----------|---------|----------|
| Node | vitest, scanner | yes | v25.8.1 locally (`engines: node >=22`) | none needed |
| `typescript` | TS scanner | yes | 6.0.3 | none needed |
| Python | pytest gate | yes | 3.14.3 locally; CI mypy targets 3.12 (`python_version = "3.12"`) | none needed |
| Local Supabase stack (Docker) | optional `delete({count})` lane proof | not probed | | an `[ASSUMED]` tag plus the fail-loud null check; clean up Docker after use (user memory) |

No blocking dependency.

## Validation Architecture

### Test Framework
| Property | Value |
|----------|-------|
| Framework | vitest 5.0.5 (TS), pytest `<9.2` with xdist (Python) |
| Config file | `vitest.config.ts` (jsdom + node projects; `scripts/**/*.test.{ts,tsx}` and `src/**/*.test.{ts,tsx}` included), `analytics-service/pytest.ini` |
| Quick run command | `npx vitest run scripts/unbounded-select-census src/__tests__/unbounded-select-census.test.ts src/lib/read-all-pages.test.ts` ; `cd analytics-service && pytest tests/test_unbounded_select_census.py -x` |
| Full suite command | `npx vitest run` ; `cd analytics-service && pytest -n auto --dist loadgroup --cov=services --cov=routers --cov=main_worker --cov-report=term-missing --cov-fail-under=80` plus `mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py` |

### Phase Requirements to Test Map
| Req ID | Behavior | Test Type | Automated Command | File Exists? |
|--------|----------|-----------|-------------------|-------------|
| DEBT-04 | Census re-measured, every site classified or fixed; a new unbounded site fails | static gate (live tree) | `npx vitest run src/__tests__/unbounded-select-census.test.ts` | Wave 0 |
| DEBT-04 | Gate arms A1-A8 can fire (red + green fixtures) | unit | `npx vitest run scripts/unbounded-select-census/scan.test.ts` | Wave 0 |
| DEBT-04 | Python gate, same arms | static gate + unit | `cd analytics-service && pytest tests/test_unbounded_select_census.py -x` | Wave 0 |
| DEBT-04 | `readAllPages`: reads past a 1000 cap, stops on empty page, rejects non-increasing key, errors on ceiling | unit with cap double | `npx vitest run src/lib/read-all-pages.test.ts` | Wave 0 |
| DEBT-04 | each Tier 1/2 TS fix returns all rows over a `maxRows: 1000` double (sweeps: `total_candidates` equals drained total; mid-drain failure returns `strategy_fetch_failed`) | unit per route/function | `npx vitest run src/app/api/cron` and the touched `queries.*` tests | partly Wave 0 (doubles change) |
| DEBT-04 | cleanup route reports `count` from the DELETE | unit (+ optional lane) | `npx vitest run src/app/api/cron/cleanup-ack-tokens/route.test.ts` | exists, must change |
| DEBT-04 | each Python fix pages under `FakeDb.max_rows = 1000` | unit | `cd analytics-service && pytest tests/<site tests> -x` | per site |
| DEBT-04 | limit-over-cap sites (gdpr-export, audit-log export, `_load_db_fills`) truncate-detect | unit | existing `gdpr-export*.test.ts`, audit-log export test, job_worker reconcile test | exist, extend |
| PROOF-01 | every gate RED on pre-fix code or neutered copy, restored `cp` + `cmp`, GREEN | procedure | recorded in each plan SUMMARY | per plan |

### Sampling Rate
- **Per task commit:** the quick run command for the touched layer.
- **Per wave merge:** full vitest run (`npx vitest run`) and the Python suite plus mypy when `analytics-service/` changed.
- **Phase gate:** full suite green before `/gsd-verify-work`.

### Wave 0 Gaps
- [ ] `scripts/unbounded-select-census/{scan.ts,policy.ts,ledger.txt,scan.test.ts}` and `src/__tests__/unbounded-select-census.test.ts` (TS gate)
- [ ] `analytics-service/tests/test_unbounded_select_census.py` (Python gate)
- [ ] `src/lib/read-all-pages.ts` + test; `src/test/helpers/postgrest-pages.ts` (cap-honouring double)
- [ ] Migration of the legacy chain doubles listed under Pitfall 1 to the new double
- [ ] Framework install: none

## Security Domain

### Applicable ASVS Categories

| ASVS Category | Applies | Standard Control |
|---------------|---------|-----------------|
| V2 Authentication | no (cron routes keep `Bearer ${CRON_SECRET}` + `safeCompare`, untouched) | existing |
| V3 Session Management | no | n/a |
| V4 Access Control | yes, weakly: paging must not widen a read | the admin/service-role reads keep their explicit `.eq()` tenant predicates; pagination adds only `order/limit/gt/range` |
| V5 Input Validation | yes | the sweeps take no request input; the helper validates keys and ceilings; `.in()` lists stay bounded |
| V6 Cryptography | no | n/a |
| V8 Data Protection / Privacy | yes | GDPR Art. 15 export completeness (L-2) is a data-subject-rights control; M-0916 stable codes keep schema names out of responses |

### Known Threat Patterns for this stack

| Pattern | STRIDE | Standard Mitigation |
|---------|--------|---------------------|
| Schema reconnaissance through raw PostgREST error text in a cron response | Information disclosure | stable codes (M-0916); fix `reconcile-strategies`, `cleanup-ack-tokens` (Open Question 5) |
| Silent truncation presented as completeness (GDPR export, audit export) | Repudiation / data-subject rights | paged read to the stated cap, then an explicit truncation signal |
| Resource exhaustion from an unbounded drain | Denial of service | `maxPages` ceiling returns an error; the export caps (`EXPORT_PER_TABLE_ROW_CAP`) stay as the memory bound |
| Anonymous page issuing N requests | Denial of service | the marketing page is anonymous; one request per 1000 strategies, ceiling-bounded |

## Sources

### Primary (HIGH confidence)
- Repo files read this session (cited inline with path:lines): `src/lib/drain-by-id.ts`, `analytics-service/services/db.py`, `src/lib/latest-holdings-per-key.ts`, `src/lib/gdpr-export.ts`, `analytics-service/services/match_engine.py`, `analytics-service/services/portfolio_limits.py`, `src/app/api/cron/{sync-funding,reconcile-strategies,cleanup-ack-tokens}/route.ts` and tests, `src/app/(marketing)/page.tsx`, `src/lib/queries.ts`, `src/app/api/me/audit-log/export/route.ts`, `src/app/api/allocator/scenario/commit/route.ts`, `vitest.config.ts`, `knip.json`, `.github/workflows/ci.yml`, `supabase/config.toml`, `supabase/schema/baseline.sql`, `scripts/copy-census/*`, `scripts/lint-migration-data-dependence*`, `analytics-service/tests/test_benchmark_since_census.py`, `tests/_scan_helpers.py`, `tests/fake_postgrest.py` + self-test, `.planning/ROADMAP.md` Phase 277, `.planning/REQUIREMENTS.md` DEBT-04, TODOS.md entry 4.
- Installed `@supabase/postgrest-js` 2.118.0 (`delete({ count })`, Prefer count header handling).
- Scanner runs at HEAD `3c0a3cb34` (TS: 768 files, 390 select chains; Python: 200 select chains).

### Secondary (MEDIUM confidence)
- PostgREST docs (configuration page: `db-max-rows` "A hard limit to the number of rows PostgREST will fetch from a view, table, or function"). The Counting, Tables-and-Views and Preferences pages do not state mutation behaviour (hence A3).

### Tertiary (LOW confidence)
- None used as authoritative.

## Metadata

**Confidence breakdown:**
- Standard stack: HIGH, no new package; existing helpers read in source.
- Architecture: HIGH for the gate shape (two direct precedents); MEDIUM for the helper design (a proposal).
- Census: HIGH for chain counts and stage deltas (reproduced); MEDIUM for the `PS`-class judgement and a few `IN` list derivations (A5).
- Pitfalls: HIGH (each cites the file read).

**Research date:** 2026-12-07
**Valid until:** 14 days (the TS and Python trees move daily; re-run both scanners before the first plan starts and treat any site-count difference as a plan input).

## Appendix: itemised census (104 TS + 72 Python), draft ledger classes

TS paths are relative to `src/`; Python paths are relative to `analytics-service/`. Classes are defined above; `DEF-T1/2/3` rows are fixed, not ledgered. `IN` and `PS` rows each need their one-line reason in the ledger (the note column gives the derivation where it is not obvious; blanks are `PS`/`IN` over an obvious parent or list). Function names and ordinals use the resolver described in the scanner predicate; the ordinal counts within (file, table, function).

### TS (104)

| # | file | table | function#ord | class | note |
|---|---|---|---|---|---|
| 1 | `app/(dashboard)/admin/deletion-requests/page.tsx` | `profiles` | `AdminDeletionRequestsPage#1` | IN | list = rows of a `.limit(200)` read |
| 2 | `app/(dashboard)/admin/intros/page.tsx` | `profiles` | `AdminIntrosPage#1` | IN | list = rows of a `.limit(200)` read |
| 3 | `app/(dashboard)/admin/intros/page.tsx` | `strategies` | `AdminIntrosPage#1` | IN | same list as #2 |
| 4 | `app/(dashboard)/admin/page.tsx` | `strategies` | `AdminPage#1` | DEF-T3 | pending-review work queue |
| 5 | `app/(dashboard)/admin/page.tsx` | `profiles` | `AdminPage#1` | DEF-T3 | pending-allocator queue |
| 6 | `app/(dashboard)/admin/page.tsx` | `profiles` | `AdminPage#2` | DEF-T3 | pending-manager queue |
| 7 | `app/(dashboard)/admin/partner-pilot/[partner_tag]/page.tsx` | `profiles` | `PartnerPilotPage#1` | PS | partner-pilot cohort |
| 8 | `app/(dashboard)/admin/partner-pilot/[partner_tag]/page.tsx` | `strategies` | `PartnerPilotPage#1` | PS | partner-pilot cohort |
| 9 | `app/(dashboard)/admin/partner-pilot/[partner_tag]/page.tsx` | `profiles` | `PartnerPilotPage#2` | IN | list = owners of cohort strategies |
| 10 | `app/(dashboard)/admin/usage/page.tsx` | `profiles` | `AdminUsagePage#1` | IN | list = PostHog heatmap rows [ASSUMED bounded upstream] |
| 11 | `app/(dashboard)/admin/users/[id]/page.tsx` | `user_app_roles` | `AdminUserDetailPage#1` | UK | PK (user_id, role), closed role set |
| 12 | `app/(dashboard)/admin/users/[id]/page.tsx` | `profiles` | `AdminUserDetailPage#2` | IN | list = granted_by of one user's roles |
| 13 | `app/(dashboard)/allocations/lib/watchlist-read.ts` | `user_favorites` | `getFavoritesWithStrategies#1` | PS |  |
| 14 | `app/(dashboard)/allocations/lib/watchlist-read.ts` | `portfolios` | `getOptimizerPrefetch#1` | PS |  |
| 15 | `app/(dashboard)/compare/page.tsx` | `strategies` | `ComparePage#1` | IN | list sliced to `COMPARE_MAX_ITEMS` = 4 |
| 16 | `app/(dashboard)/recommendations/page.tsx` | `strategy_analytics` | `RecommendationsPage#1` | IN | list = RPC rows (`TOP_N_CANDIDATES` = 30) |
| 17 | `app/(dashboard)/recommendations/page.tsx` | `strategies` | `RecommendationsPage#1` | IN | same list as #16 |
| 18 | `app/(dashboard)/strategies/new/wizard/steps/MetadataStep.tsx` | `discovery_categories` | `MetadataStep#1` | REF |  |
| 19 | `app/(dashboard)/strategies/new/wizard/steps/SyncPreviewStep.tsx` | `strategy_keys` | `SyncPreviewStep#1` | PS | composite members, route cap `MAX_COMPOSITE_MEMBERS` = 10 |
| 20 | `app/(dashboard)/strategies/page.tsx` | `strategies` | `StrategiesPage#1` | PS |  |
| 21 | `app/(dashboard)/strategies/page.tsx` | `strategy_shares` | `StrategiesPage#1` | IN | list = owner's unpublished strategies; `strategy_shares_strategy_id_key` UNIQUE |
| 22 | `app/(dashboard)/strategies/page.tsx` | `contact_requests` | `StrategiesPage#1` | DEF-T3 | contact_requests fan-out over a manager's strategies; unique (allocator_id, strategy_id) |
| 23 | `app/(dashboard)/strategies/page.tsx` | `strategy_keys` | `StrategiesPage#1` | PS |  |
| 24 | `app/(dashboard)/strategies/page.tsx` | `api_keys` | `StrategiesPage#1` | IN | list = key ids of the owner's strategies |
| 25 | `app/(marketing)/page.tsx` | `strategies` | `getSocialProofStats#2` | DEF-T1 | marketing headline AUM sum (named candidate) |
| 26 | `app/api/admin/allocators/[id]/holdings/route.ts` | `portfolio_strategies` | `GET#1` | PS |  |
| 27 | `app/api/admin/compute-jobs/route.ts` | `compute_job_kinds` | `GET#1` | REF |  |
| 28 | `app/api/admin/match/allocators/route.ts` | `profiles` | `GET#1` | DEF-T2 | all allocators on the platform |
| 29 | `app/api/admin/match/allocators/route.ts` | `match_batches` | `GET#1` | DEF-T2 | all retained batches of all allocators (retention keeps 7 each) |
| 30 | `app/api/admin/match/allocators/route.ts` | `allocator_preferences` | `GET#1` | DEF-T2 | `.in(user_id, <all allocators>)`: inherits #28's unbounded list |
| 31 | `app/api/admin/match/allocators/route.ts` | `match_decisions` | `GET#1` | DEF-T2 | all sent_as_intro rows of all allocators |
| 32 | `app/api/admin/match/decisions/route.ts` | `match_decisions` | `DELETE#1` | MUT | `uniq_match_dec_sent_per_pair` + per-holding unique indexes |
| 33 | `app/api/admin/match/eval/route.ts` | `profiles` | `GET#1` | IN | list = ids in the eval's `missed` rows [ASSUMED bounded by eval] |
| 34 | `app/api/admin/match/eval/route.ts` | `strategies` | `GET#1` | IN | same list as #33 |
| 35 | `app/api/admin/partner-import/route.ts` | `profiles` | `POST#1` | IN | list <= `MAX_IMPORT_ROWS` = 500; one row per email [ASSUMED unique] |
| 36 | `app/api/admin/partner-import/route.ts` | `strategies` | `POST#1` | DEF-T3 | fan-out: strategies of up to 500 managers (`MAX_IMPORT_ROWS` = 500) |
| 37 | `app/api/admin/users/[id]/roles/route.ts` | `user_app_roles` | `fetchUserRoles#1` | UK |  |
| 38 | `app/api/alerts/[id]/acknowledge/route.ts` | `portfolios` | `POST#1` | PS |  |
| 39 | `app/api/allocator/scenario/saved/route.ts` | `scenarios` | `GET#1` | PS | RLS-only scoping, no `.eq` on the wire (`scenarios_owner`: `allocator_id = auth.uid()`) |
| 40 | `app/api/allocator/scenario/saved/route.ts` | `scenario_shares` | `GET#1` | UIS | `scenario_shares_one_active_idx`: one active share per scenario; RLS-only owner scoping |
| 41 | `app/api/allocator/scenario/share/revoke/route.ts` | `scenario_shares` | `POST#1` | MUT | `scenario_shares_one_active_idx` |
| 42 | `app/api/bridge/outcome/[id]/curves/route.ts` | `strategy_analytics` | `GET#1` | IN |  |
| 43 | `app/api/cron/cleanup-ack-tokens/route.ts` | `used_ack_tokens` | `handle#1` | DEF-T1 | named candidate: deletion count from `data.length` |
| 44 | `app/api/cron/reconcile-strategies/route.ts` | `strategies` | `handle#1` | DEF-T1 | named candidate (reconcile sweep) |
| 45 | `app/api/cron/sync-funding/route.ts` | `strategies` | `handle#1` | DEF-T1 | named candidate (funding sweep) |
| 46 | `app/api/keys/[id]/memberships/route.ts` | `strategy_keys` | `GET#1` | PS |  |
| 47 | `app/api/keys/[id]/memberships/route.ts` | `strategies` | `GET#1` | PS |  |
| 48 | `app/api/keys/feeds/route.ts` | `api_keys` | `GET#1` | PS |  |
| 49 | `app/api/keys/feeds/route.ts` | `strategy_keys` | `GET#1` | PS |  |
| 50 | `app/api/keys/feeds/route.ts` | `strategies` | `GET#1` | PS |  |
| 51 | `app/api/portfolio-alerts/route.ts` | `portfolios` | `GET#1` | PS |  |
| 52 | `app/api/portfolio-alerts/route.ts` | `portfolios` | `PATCH#1` | PS |  |
| 53 | `app/api/portfolio-strategies/alias/route.ts` | `portfolio_strategies` | `PATCH#1` | MUT |  |
| 54 | `app/api/portfolio-strategies/allocation/route.ts` | `portfolio_strategies` | `POST#1` | MUT |  |
| 55 | `app/api/portfolio-strategies/allocation/route.ts` | `portfolio_strategies` | `DELETE#1` | MUT |  |
| 56 | `app/api/strategies/[id]/ownership/route.ts` | `portfolios` | `PATCH#1` | PS |  |
| 57 | `app/api/strategies/[id]/ownership/route.ts` | `portfolio_strategies` | `PATCH#1` | IN | composite PK (portfolio_id, strategy_id): `.eq(strategy_id)` + `.in(portfolio_id)` is at most one row per listed portfolio |
| 58 | `app/api/strategies/composite/members/route.ts` | `strategy_keys` | `GET#1` | PS |  |
| 59 | `app/api/strategies/composite/set-members/route.ts` | `api_keys` | `POST#1` | IN | list = composite members (<= 10) |
| 60 | `app/scenario-share/[token]/page.tsx` | `strategies` | `ScenarioSharePage#1` | IN |  |
| 61 | `app/scenario-share/[token]/page.tsx` | `strategy_analytics` | `ScenarioSharePage#1` | IN |  |
| 62 | `components/exchanges/AllocatorExchangeManager.tsx` | `allocator_equity_derived` | `AllocatorExchangeManager#1` | IN | RLS-scoped; PK (allocator_id, kind) |
| 63 | `components/org/OrganizationTab.tsx` | `organization_members` | `loadData#1` | PS | RLS-only (`org_members_read` via `is_org_member`): the caller's own memberships |
| 64 | `components/org/OrganizationTab.tsx` | `organization_invites` | `loadData#1` | PS |  |
| 65 | `components/strategy/ApiKeyManager.tsx` | `api_keys` | `loadKeys#1` | PS | RLS-only (`api_keys_owner`: `user_id = auth.uid()`) |
| 66 | `components/strategy/StrategyForm.tsx` | `discovery_categories` | `StrategyForm#1` | REF |  |
| 67 | `lib/admin/match.ts` | `contact_requests` | `getAllocatorMatchPayload#1` | PS |  |
| 68 | `lib/admin/match.ts` | `match_candidates` | `getAllocatorMatchPayload#1` | WC | writer cap `TOP_N_CANDIDATES` 30 + `TOP_N_EXCLUDED` 50 per batch |
| 69 | `lib/admin/match.ts` | `strategy_analytics` | `getAllocatorMatchPayload#1` | IN |  |
| 70 | `lib/auth.ts` | `user_app_roles` | `fetchUserRolesResult#1` | UK |  |
| 71 | `lib/discovery/shared-account-partners.ts` | `strategy_keys` | `getSharedAccountPartners#1` | DEF-T3 | chunk 100 x composite members 10 = 1000 = cap, no headroom |
| 72 | `lib/discovery/shared-account-partners.ts` | `api_keys` | `getSharedAccountPartners#1` | IN |  |
| 73 | `lib/finalize-rerun.ts` | `strategy_keys` | `decideFinalizeRerun#1` | PS |  |
| 74 | `lib/finalize-rerun.ts` | `compute_jobs` | `decideFinalizeRerun#2` | UIS | `compute_jobs_one_inflight_per_kind_strategy` partial unique index |
| 75 | `lib/intro/snapshot.ts` | `portfolio_strategies` | `computePortfolioSnapshot#1` | PS |  |
| 76 | `lib/queries.ts` | `strategies` | `getPercentiles#1` | DEF-T1 | named candidate: queries.ts discovery aggregate (category-filtered) |
| 77 | `lib/queries.ts` | `strategies` | `getPercentiles#2` | DEF-T1 | named candidate: queries.ts discovery aggregate |
| 78 | `lib/queries.ts` | `strategies` | `getStrategiesByCategory#1` | DEF-T1 | named candidate: queries.ts discovery aggregate |
| 79 | `lib/queries.ts` | `strategies` | `getMyStrategies#1` | PS |  |
| 80 | `lib/queries.ts` | `strategy_keys` | `getStrategylessActiveKeys#1` | PS |  |
| 81 | `lib/queries.ts` | `api_keys` | `getStrategylessActiveKeys#1` | PS |  |
| 82 | `lib/queries.ts` | `strategies` | `getStrategylessActiveKeys#1` | PS |  |
| 83 | `lib/queries.ts` | `strategies` | `getOwnRowPercentiles#1` | DEF-T1 | named candidate: queries.ts discovery aggregate |
| 84 | `lib/queries.ts` | `strategies` | `getPopulatedCategorySlugs#1` | DEF-T1 | named candidate: queries.ts discovery aggregate |
| 85 | `lib/queries.ts` | `portfolios` | `getUserPortfolios#1` | PS |  |
| 86 | `lib/queries.ts` | `decks` | `getDecks#1` | REF | `decks_read ... USING (true)`: every deck is readable, there is no owner column; curated list `[ASSUMED]` |
| 87 | `lib/queries.ts` | `portfolio_strategies` | `getPortfolioStrategies#1` | PS |  |
| 88 | `lib/queries.ts` | `strategies` | `getOwnCapitalStrategies#1` | PS |  |
| 89 | `lib/queries.ts` | `portfolio_alerts` | `getPortfolioAlerts#1` | UIS | `portfolio_alerts_dedup_unacked` (portfolio_id, alert_type) + weekly rebalance_drift index |
| 90 | `lib/queries.ts` | `allocation_events` | `getAllocationEvents#1` | DEF-T3 | append-only event log, no retention |
| 91 | `lib/queries.ts` | `portfolios` | `getAllocatorAggregates#1` | PS |  |
| 92 | `lib/queries.ts` | `api_keys` | `getUserApiKeys#1` | PS |  |
| 93 | `lib/queries.ts` | `allocator_equity_derived` | `readMarksStart#1` | IN |  |
| 94 | `lib/queries.ts` | `match_decisions` | `getMyAllocationDashboard#1` | PS |  |
| 95 | `lib/queries.ts` | `bridge_outcomes` | `getMyAllocationDashboard#2` | PS |  |
| 96 | `lib/queries.ts` | `strategies` | `getMyAllocationDashboard#1` | IN | list = candidate ids from a batch JSONB (<= 80) |
| 97 | `lib/queries.ts` | `portfolio_strategies` | `getMyAllocationDashboard#1` | PS |  |
| 98 | `lib/queries.ts` | `portfolio_alerts` | `getMyAllocationDashboard#1` | UIS | same unique-index family as #89 |
| 99 | `lib/queries.ts` | `match_decisions` | `getMyAllocationDashboard#2` | PS |  |
| 100 | `lib/queries.ts` | `bridge_outcomes` | `getMyAllocationDashboard#3` | PS |  |
| 101 | `lib/queries.ts` | `bridge_outcome_dismissals` | `getMyAllocationDashboard#1` | PS |  |
| 102 | `lib/queries.ts` | `user_favorites` | `getMyWatchlist#1` | PS |  |
| 103 | `lib/strategy-shape.ts` | `strategy_keys` | `readCompositeMemberKeyIds#1` | PS |  |
| 104 | `lib/venue-identity.ts` | `api_keys` | `readLiveSameLoginKeys#1` | PS |  |

### Python (72)

| # | file | table | function#ord | class | note |
|---|---|---|---|---|---|
| 1 | `routers/cron.py` | `api_keys` | `cron_sync#1` | DEF-T1 | the Python twin of the two TS sweeps (all active connected keys) |
| 2 | `routers/cron.py` | `<_STRATEGY_SYNC_CURSOR_TABLE>` | `cron_sync#1` | IN | chunk 50 |
| 3 | `routers/cron.py` | `portfolio_strategies` | `cron_sync#1` | DEF-T3 | fan-out: strategies in many portfolios, chunk 50 |
| 4 | `routers/cron.py` | `portfolios` | `cron_sync#1` | IN | chunk 50 |
| 5 | `routers/simulator.py` | `strategy_analytics` | `portfolio_simulator#1` | IN |  |
| 6 | `routers/simulator.py` | `portfolio_strategies` | `portfolio_simulator#1` | PS | portfolio membership; read followed by `assert_portfolio_within_cap` (100) |
| 7 | `routers/portfolio.py` | `portfolio_strategies` | `portfolio_optimizer#1` | PS |  |
| 8 | `routers/portfolio.py` | `strategy_analytics` | `portfolio_optimizer#1` | IN |  |
| 9 | `routers/portfolio.py` | `portfolio_strategies` | `portfolio_bridge#1` | PS |  |
| 10 | `routers/portfolio.py` | `strategy_analytics` | `portfolio_bridge#1` | IN |  |
| 11 | `routers/portfolio.py` | `portfolio_strategies` | `_compute_portfolio_analytics#1` | PS |  |
| 12 | `routers/portfolio.py` | `strategy_analytics` | `_compute_portfolio_analytics#1` | IN |  |
| 13 | `routers/portfolio.py` | `strategies` | `_generate_rebalance_drift_alert#1` | IN | chunked_in_query, chunk 200 |
| 14 | `routers/portfolio.py` | `strategy_analytics` | `portfolio_optimizer#2` | IN |  |
| 15 | `routers/portfolio.py` | `strategy_analytics` | `portfolio_bridge#2` | IN |  |
| 16 | `routers/portfolio.py` | `weight_snapshots` | `_generate_rebalance_drift_alert#1` | DEF-T2 | latest-per-strategy over a daily series, 1 row per strategy per day |
| 17 | `routers/portfolio.py` | `strategy_analytics` | `verify_strategy#1` | IN |  |
| 18 | `routers/portfolio.py` | `portfolio_alerts` | `_generate_alerts#1` | UIS | (portfolio_id, alert_type) unique while unacknowledged; list = distinct alert types of one compute |
| 19 | `routers/match.py` | `strategies` | `_load_candidate_universe#1` | DEF-T1 | match-engine universe: every published strategy |
| 20 | `routers/match.py` | `strategy_analytics` | `_load_candidate_universe#1` | IN | chunked_in_query, chunk 200 |
| 21 | `routers/match.py` | `portfolios` | `_load_allocator_context#1` | PS |  |
| 22 | `routers/match.py` | `strategy_analytics` | `_load_allocator_context#1` | IN | chunked_in_query, chunk 200 |
| 23 | `routers/match.py` | `match_decisions` | `_load_allocator_context#1` | PS |  |
| 24 | `routers/match.py` | `portfolio_strategies` | `_load_allocator_context#1` | PS |  |
| 25 | `scripts/walletoffset_probe.py` | `api_keys` | `_load_keys#1` | DEF-SCRIPT | operator probe: every key on an exchange |
| 26 | `scripts/bybit_reconcile.py` | `strategies` | `_load_strategies#1` | PS |  |
| 27 | `scripts/bybitreads_probe.py` | `api_keys` | `_load_keys#1` | DEF-SCRIPT | operator probe |
| 28 | `scripts/phase12_kill_switch.py` | `strategy_analytics` | `main#1` | DEF-SCRIPT | operator script: every strategy_analytics row |
| 29 | `scripts/deribit_options_smoothed_probe.py` | `strategy_keys` | `_load_members#1` | PS |  |
| 30 | `scripts/navbreach_anchor_probe.py` | `strategy_keys` | `_load_members#1` | PS |  |
| 31 | `scripts/deribit_acceptance.py` | `strategy_analytics` | `_load_persisted#1` | UK |  |
| 32 | `scripts/bybit_upnl_probe.py` | `api_keys` | `_load_keys#1` | DEF-SCRIPT | operator probe |
| 33 | `scripts/phase35_backfill_enqueue.py` | `api_keys` | `main#1` | DEF-SCRIPT | operator backfill |
| 34 | `scripts/phase35_backfill_enqueue.py` | `compute_jobs` | `main#1` | DEF-SCRIPT | operator backfill |
| 35 | `scripts/derivegaps_probe.py` | `api_keys` | `_load_keys#1` | DEF-SCRIPT | operator probe |
| 36 | `services/equity_reconstruction.py` | `token_price_history` | `_sel#1` | DEF-T2 | daily close rows over [start, end]; no ORDER BY |
| 37 | `services/flow_price_store.py` | `<FLOW_PRICES_TABLE>` | `read_flow_prices#1` | IN | chunk + `len(rows) > len(chunk)` raise |
| 38 | `services/match_eval.py` | `match_decisions` | `compute_hit_rate_metrics#1` | DEF-T3 | sent_as_intro rows in the eval window |
| 39 | `services/match_eval.py` | `profiles` | `compute_hit_rate_metrics#1` | PS |  |
| 40 | `services/strategy_matching.py` | `strategy_analytics` | `find_matched_strategy#1` | IN |  |
| 41 | `services/position_reconstruction.py` | `strategies` | `_fetch_siblings#1` | PS |  |
| 42 | `services/position_reconstruction.py` | `position_snapshots` | `_fetch_snapshots#1` | DEF-T1 | ascending order: keeps the OLDEST 1000 daily snapshots |
| 43 | `services/position_reconstruction.py` | `trades` | `_fetch_fills#1` | DEF-T1 | ascending order: keeps the OLDEST 1000 fills |
| 44 | `services/okx_opening_balance.py` | `token_price_history` | `_sel#1` | UK |  |
| 45 | `services/account_identity.py` | `strategy_keys` | `_q#1` | PS |  |
| 46 | `services/account_identity.py` | `api_keys` | `_q#1` | PS |  |
| 47 | `services/okx_archive_fills_chain.py` | `api_keys` | `_read_account_keys#1` | PS |  |
| 48 | `services/okx_archive_fills_chain.py` | `compute_jobs` | `_read_recent_jobs#1` | DEF-T3 | `created_at > cutoff` window over one account's keys; jobs are time-written, so not `PS`. Only `any(...)` is used: page, or fix with an exists-style read |
| 49 | `services/allocator_positions.py` | `allocator_equity_derived` | `_read#1` | IN |  |
| 50 | `services/ops_alert_open.py` | `cron_runs` | `_select#1` | OP | single-flight row expected; more-than-one is handled explicitly |
| 51 | `services/okx_archive_fills.py` | `strategies` | `_load_strategies#1` | PS |  |
| 52 | `services/okx_archive_fills.py` | `api_keys` | `_load_account_keys#1` | PS |  |
| 53 | `services/okx_archive_job.py` | `strategy_analytics` | `_load#1` | IN |  |
| 54 | `services/okx_archive_job.py` | `strategies` | `_load_strategies#1` | IN |  |
| 55 | `services/okx_archive_job.py` | `api_keys` | `_load_target_keys#1` | IN |  |
| 56 | `services/job_worker.py` | `api_keys` | `_sel_owner_keys#1` | PS |  |
| 57 | `services/job_worker.py` | `portfolio_strategies` | `_load_portfolio_ids#1` | DEF-T3 | every portfolio holding a strategy |
| 58 | `services/job_worker.py` | `strategies` | `_read_strategies#1` | PS |  |
| 59 | `services/job_worker.py` | `portfolio_strategies` | `_load_links#1` | PS |  |
| 60 | `services/job_worker.py` | `strategy_keys` | `_load_members#1` | PS |  |
| 61 | `services/job_worker.py` | `strategy_analytics` | `_load_strategy_sharpes#1` | IN |  |
| 62 | `services/job_worker.py` | `portfolio_alerts` | `_count_alerts#1` | CNT | count only: `select("id", count=exact)` without `head=True` |
| 63 | `services/job_worker.py` | `api_keys` | `_load_keys#1` | PS |  |
| 64 | `services/job_worker.py` | `portfolio_alerts` | `_load_existing_alerts#1` | DEF-T3 | unique-index bounded per portfolio, but the `.in_(portfolio_id, …)` list comes from #57's unbounded read (treated like TS #30) |
| 65 | `services/job_worker.py` | `allocator_equity_derived` | `_load_key_inputs#1` | PS |  |
| 66 | `services/job_worker.py` | `allocator_equity_derived` | `_load_read_incomplete_markers#1` | PS |  |
| 67 | `services/job_worker.py` | `trades` | `_select_existing#1` | IN | chunk 100; (strategy, exchange, fill id) |
| 68 | `services/feedback_engine.py` | `match_batches` | `_fetch_score_breakdowns#1` | RET | `_retention_sweep(keep=7)` bounds it at run time |
| 69 | `services/feedback_engine.py` | `match_candidates` | `_fetch_score_breakdowns#1` | WC | per batch <= 80 rows, <= 8 batches |
| 70 | `services/feedback_engine.py` | `bridge_outcomes` | `_fetch_eligible_outcomes#1` | PS |  |
| 71 | `services/feedback_engine.py` | `bridge_outcomes` | `_fetch_eligible_outcomes#2` | PS |  |
| 72 | `services/mt5_session_episodes.py` | `cron_runs` | `_select#1` | OP | single-flight row expected |

Plus the limit-over-cap sites outside the 176: `app/api/me/audit-log/export/route.ts` (`.limit(10000)`), `lib/gdpr-export.ts` `fetchRowsForSpec` (4 reads), `services/job_worker.py` `_load_db_fills` (`.limit(50_000)`); and the accepted limit-at-cap sites that detect reaching it or are page sizes: `app/api/alert-digest/route.ts` (`rows.length === ALERT_FETCH_LIMIT` warn), `lib/latest-holdings-per-key.ts` (2), `lib/portfolio-exposure.ts`, `lib/factsheet/benchmark-source.ts`, `lib/factsheet/composite-read-path.ts` (page sizes of exactly 1000 inside keyset loops).
