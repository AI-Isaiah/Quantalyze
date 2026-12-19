# Phase 277: PAGINATE - Context

**Gathered:** 2026-12-07
**Status:** Ready for planning

<domain>
## Phase Boundary

DEBT-04. PostgREST caps every response at `max_rows` (1000 on the hosted project, and `supabase/config.toml` sets the same for the local stack). It answers HTTP 200 with `error: null` and a partial body. A read with no bound therefore truncates silently once its filtered row set passes 1000 rows.

This phase delivers three things:

1. A census of unbounded `.select()` chains, re-measured at HEAD and itemised site by site, with each site classified.
2. A fix for every site whose filtered row set can grow past 1000 rows. The fix is a COUNT, `.range()` or keyset pagination, or an explicit `.limit()` that says so and detects reaching its cap.
3. A static gate that fails on a new unbounded site.

The named candidates must all be in the census: the `sync-funding` and `reconcile-strategies` cron sweeps, the `allocator/scenario/commit` holdings recompute, the `queries.ts` discovery aggregates, the marketing headline AUM sum, and `cron/cleanup-ack-tokens`'s reported deletion count.

### Rough reading at origin/main 5633b72d, taken while writing this context (not the gate, not the census)

A throwaway AST scan counted the `.from("<literal>")…select(…)` chains (or `.table(...)` in Python) that have no `.limit`, `.range`, `.single`, `.maybeSingle`/`maybe_single`, `.csv` or `head: true`. Tests were excluded.

- `src/` (TS): **141** chains. `strategies` has 43, `profiles` 12, `api_keys` 11, `strategy_keys` 8, `portfolio_strategies` 8, `portfolios` 7, and a long tail. Many are bounded by a primary-key `.eq("id", …)`, by an `.in()` over an input list, or are mutations returning one row. Those are not defects, but the census has to say so per site.
- `analytics-service/` (Python, excluding `tests/`): **91** chains. `strategy_analytics` has 14, `api_keys` 13, `strategies` 9, `portfolio_strategies` 8, `csv_daily_returns` 7, `trades` 4, and others.

The planner re-measures these with the real gate. These figures only size the work.

</domain>

<decisions>
## Implementation Decisions

### Scope of the census
- The census covers both read layers that talk to PostgREST: the Next.js app (`src/**/*.ts(x)`, tests excluded) and the analytics service (`analytics-service/**/*.py`, `tests/` excluded). The Python service's supabase-py reads hit the same `max_rows` cap, and the goal names the class, not one layer. `scripts/` (operator tools) and test files are out of the census. Their omission is recorded in the census header with that reason.
- `.rpc()` calls returning SETOF are capped too but are not `.select()` chains. They are recorded in the census header as a named, unmeasured residual, not fixed here (see Deferred).

### What counts as a defect and what fixes it
- A site is a defect when its filtered row set can grow past 1000 rows with time or with platform growth, for example every strategy, every row of a per-strategy daily series, or every token. A site bounded by construction is classified with a reason from a closed set and left alone. That covers a primary-key or unique-key equality, an `.in()` over an input list that is itself bounded, a closed reference table, or a mutation filtered to one row.
- Each defect site gets one of the three fixes DEBT-04 names. A COUNT (`count: "exact"`, with `head: true` for reads) applies when only the number is used. Pagination applies when every row is needed. An explicit `.limit(N)` with a comment saying why applies when a bounded top-N is the intended meaning. A `.limit()` that equals or exceeds the 1000 cap must detect reaching it and fail loud or report truncation by name. It never treats the page as whole (repo precedent: `HoldingsReadTruncated`, `drain-by-id.ts`, `paginated_select`'s `PaginatedSelectTruncated`).
- `cron/cleanup-ack-tokens` reports its deletion count from `count: "exact"` on the DELETE, not from the length of a RETURNING body.

### Gate design
- The gate is a static census scanner for each layer. A TS scanner runs as a vitest test, and a Python AST scanner runs as a pytest under `analytics-service/tests/` (precedent: `test_benchmark_since_census.py`). Each fails with file, line, table and the three remedies when a chain is unbounded and not accounted for.
- Chains bounded by syntax are accepted automatically: `.limit`, `.range`, `.single`, `.maybeSingle`/`maybe_single`, `head: true`, and a primary-key `.eq("id", …)`. Every other unbounded chain needs an entry in a tracked ledger that names the file, table and enclosing function, with a reason class from the closed set above. The ledger is the itemised census of bounded-by-construction sites. Defect sites are fixed, not ledgered.
- The gate also fails on a stale ledger entry, meaning one that no longer matches a real site, and on an unknown reason class. Both are tested with a red and a green fixture, and PROOF-01 neuters each arm on the real scanner.
- The ledger is not shrink-only. Other phases legitimately add key-bounded reads, and a new entry carries a reviewed reason in its PR diff. It must never be used to excuse a growth-table read. The ledger header says so.

### Decided autonomously
- [Fix mechanics] Q: "Add a SQL aggregate RPC for the marketing AUM sum and the discovery aggregates?" → Selected: "No new migrations in this phase. Use COUNT or pagination from the client, unless research shows a site cannot be fixed without one, and then stop and report." — avoiding a migration keeps every change in application code, which a later phase can replace with an RPC at no cost.
- [Fix mechanics] Q: "Which pagination helper?" → Selected: "Reuse the existing ones. Python: `paginated_select` in `services/db.py`. TS: `drain-by-id.ts`'s keyset discipline, or one small shared `.range()`/keyset helper in `src/lib` if no existing one fits. No per-site hand-rolled loops." — internal helper choice, local to the sites.
- [Fix mechanics] Q: "Page order for the cron sweeps?" → Selected: "A total order on the `id` primary key; stop on an empty page, never on a short one." — internal read shape, repo precedent in `drain-by-id.ts`.
- [Gate] Q: "Ledger keyed by line number?" → Selected: "No. Key by file, table and enclosing function, plus an ordinal when one function holds several chains on the same table." — line numbers drift (the `[164.7-CITATION-DRIFT-01]` class), and the key format is internal to the gate.
- [Gate] Q: "Where does the TS gate run?" → Selected: "As a vitest test in the existing frontend shards, so the `frontend` aggregator already gates it; the scanner itself in `scripts/`." — moving it into another job later is a one-file change.

### Plan-time resolutions of the research's open questions (2026-12-07, phase agent; no founder ruling is named for any of these)
- OQ1: the closed reason set is widened by five judged classes: `PS` (parent-scoped entity set created by the parent's own action, refused for any table with a time-driven writer), `UIS` (partial unique index), `WC` (writer-side constant), `RET` (a retention sweep that runs; the note names the sweep), `OP` (operational singleton). Each ledger row carries its own note, and the ledger header states that `PS` means bounded by human usage, not by a schema cap.
- OQ2: `analytics-service/scripts/` is out of the census with the same reason as the root `scripts/` (operator tools run by hand), and the gate header names the directory and its chain count.
- OQ3: the gate gains a `limit-over-cap` arm (a `.limit(N)` whose resolved N exceeds 1000 is refused), and all six such sites are fixed so their truncation flags become true.
- OQ4: the new TS helper stops on an empty page. `paginated_select` stays unchanged; its short-page stop is accepted because hosted `max_rows` equals its default `page_size` of 1000, and the Python gate header says so.
- OQ5: the touched cron routes return stable codes (M-0916). That covers `reconcile-strategies` and `cleanup-ack-tokens`, and the one test arm that pins the raw message is updated.
- OQ6: every defect site is fixed (Tiers 1 to 3, the `CNT` site and the six limit-over-cap sites). Defects are fixed, not ledgered, per the gate decision above and SC-2.
- OQ7: one request per 1000 strategies on the marketing page is accepted. An RPC stays deferred.
- OQ8: `delete({ count: "exact" })` ships with a fail-loud null check. A live-database proof is added if an existing live-db lane can carry it without new infrastructure.

### Claude's Discretion
- Plan split and wave layout (for example census and gate, then TS fixes, then Python fixes), page sizes, exact ledger file names and the reason-class vocabulary, as long as the decisions above hold.

</decisions>

<code_context>
## Existing Code Insights

### Reusable Assets
- `src/lib/drain-by-id.ts`: a keyset drain on the `id` PK that stops on an empty page and collapses natural-key duplicates.
- `src/lib/portfolio-exposure.ts`, `src/app/(dashboard)/compare/lib/holding-compare-adapter.ts`, `src/lib/discovery/shared-account-partners.ts`: `.range()` page loops with a total order.
- `analytics-service/services/db.py`: `paginated_select(builder, order_by, page_size, hard_cap_pages, truncation_hint)` raises `PaginatedSelectTruncated`.
- `analytics-service/tests/test_benchmark_since_census.py`: the AST-census test precedent. `scripts/lint-app-guc.mjs` and `scripts/lint-migration-data-dependence.mjs`: scanner-with-fixtures precedent.

### Established Patterns
- Error envelopes on cron routes are stable codes, never raw DB messages (M-0916). Keep that on every touched route.
- Cron responses report `total_candidates`. After pagination it must be the full count, never a page.

### Integration Points
- `src/app/api/cron/sync-funding/route.ts` and `src/app/api/cron/reconcile-strategies/route.ts`: `strategies` joined with `api_keys!inner`, no bound.
- `src/app/api/cron/cleanup-ack-tokens/route.ts`: `delete().lt(...).select("token_hash")`, with the count from `data.length`.
- `src/app/(marketing)/page.tsx`: an unfiltered `strategies` select.
- `src/lib/queries.ts`: several unfiltered or lightly filtered `strategies` selects (discovery aggregates).
- `src/app/api/allocator/scenario/commit/route.ts` (or the path research confirms): the holdings recompute.

</code_context>

<specifics>
## Specific Ideas

- Every gate the phase relies on must pass PROOF-01: RED on pre-fix code or a neutered copy with its named arm, restored from a byte backup (`cp`, then `cmp`), then GREEN. The plan SUMMARY records the neuter edit, the command, the RED line and the GREEN line verbatim.
- The analytics-service checks include strict mypy and run pytest only from `analytics-service/`.

</specifics>

<deferred>
## Deferred Ideas

- `.rpc()` set-returning calls under the same `max_rows` cap. They are recorded in the census header as unmeasured and are not fixed in this phase.
- SQL aggregate RPCs for the marketing AUM sum and the discovery aggregates, if client-side pagination ever proves too slow.

</deferred>
