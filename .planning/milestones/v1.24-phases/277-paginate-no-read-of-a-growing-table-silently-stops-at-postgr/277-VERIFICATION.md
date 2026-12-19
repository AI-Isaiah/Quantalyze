---
phase: 277-paginate-no-read-of-a-growing-table-silently-stops-at-postgr
verified: 2026-12-09T20:45:00Z
status: passed
score: 4/4 must-haves verified
verified_at_sha: 91cc10ab7887b02e0b5c5f788d8131ef65ce3d68
drift_subjects:
  - src/lib/read-all-pages.ts
  - scripts/unbounded-select-census/scan.ts
  - scripts/unbounded-select-census/judge.ts
  - scripts/unbounded-select-census/policy.ts
  - scripts/unbounded-select-census/run.ts
  - scripts/unbounded-select-census/ledger-ts.txt
  - scripts/unbounded-select-census/ledger-py.txt
  - src/__tests__/unbounded-select-census.test.ts
  - src/__tests__/cleanup-ack-tokens-delete-count.test.ts
  - analytics-service/tests/test_unbounded_select_census.py
  - analytics-service/tests/fake_postgrest.py
  - src/app/api/cron/sync-funding/route.ts
  - src/app/api/cron/reconcile-strategies/route.ts
  - src/app/api/cron/cleanup-ack-tokens/route.ts
  - src/app/(marketing)/page.tsx
  - src/lib/queries.ts
  - src/lib/gdpr-export.ts
  - src/lib/latest-holdings-per-key.ts
  - analytics-service/routers/cron.py
  - analytics-service/routers/match.py
  - analytics-service/routers/portfolio.py
  - analytics-service/services/job_worker.py
  - analytics-service/services/position_reconstruction.py
behavior_unverified: 0
overrides_applied: 0
---

# Phase 277: PAGINATE Verification Report

**Phase Goal:** No unbounded `.select()` on an unbounded-growth table can silently truncate at PostgREST's 1000-row cap. The "7 remaining sites" figure was never itemised, so the census is re-measured at HEAD before any site changes. (DEBT-04)
**Verified:** 2026-12-09 at HEAD `91cc10ab7887b02e0b5c5f788d8131ef65ce3d68` (phase base `4001a44b2`, 97 commits)
**Status:** passed
**Re-verification:** No, initial verification.

## Goal Achievement

### Observable Truths (ROADMAP Success Criteria)

| # | Truth | Status | Evidence |
|---|-------|--------|----------|
| 1 | The census is re-measured at HEAD and itemised site by site, covering all six named candidates | VERIFIED | `ledger-ts.txt` has 82 rows and `ledger-py.txt` 49, each with `ENTRY_COUNT` equal to the live row count. The live TS scan (`run.ts`) printed 82 findings, all ledgered. The live Python scan reports `findings=49`, `ledger rows=49`. The defect sites were fixed rather than ledgered; they are itemised in `277-RESEARCH.md` (104 TS and 72 Python sites, 38 fix sites) and in `277-14-SUMMARY.md` (38 former keys, 0 of 38 in a ledger). The named candidates: sync-funding, reconcile-strategies, marketing AUM and the `queries.ts` aggregates are fixed. `cleanup-ack-tokens` reads its count from `delete({count:"exact"})`. `allocator/scenario/commit` is closed at HEAD, and the TS ledger header records that. It reads through `fetchLatestHoldingsPerKey`, whose two row reads are `.limit(HOLDINGS_ROW_CAP)` followed by a fail-loud `>=` check (`latest-holdings-per-key.ts:63,402-405,593-596`). |
| 2 | Each itemised site uses a COUNT, `.range()` pagination, or an explicit `.limit()` that says so | VERIFIED | Both live scans show `LIMIT_OVER_CAP 0` and no unaccounted chain. Read in code: `sync-funding` and `reconcile-strategies` use `readAllPages` keyset on `id`. Both stop on an empty page, return a stable `strategy_fetch_failed` code, and enqueue in batches of 50. The marketing AUM sum uses `readAllPages` over `id` and `aum`, and a failed page gives the dash rather than a partial sum. `cleanup-ack-tokens` uses `.delete({count:"exact"})`, returns 500 `cleanup_count_unavailable` when the count is null, and has no `.select()`. `getPercentiles` pages by `id` with an error-as-value path. Python: 19 `paginated_select` call sites (`cron.py` 2313 and 2659, `match.py` 434, `job_worker.py` 18420 and others), and `_count_alerts` uses `count=exact, head=True`. The six TS `limit-at-cap` residuals are each fail-loud, paged, or warn at the cap (alert-digest). `read-all-pages.ts` stops on an empty page, fails on a failed page, and is bounded by `maxPages` and `maxRows` with a `truncated` flag. |
| 3 | A test or static gate fails on a new unbounded site | VERIFIED | The TS census (`scripts/unbounded-select-census/{scan,judge,policy}.ts`, `src/__tests__/unbounded-select-census.test.ts`) and the Python census (`analytics-service/tests/test_unbounded_select_census.py`) are both strict. No `pending` directory exists (`git ls-files` is empty), and grep finds no `pending` token or `TODOS` read in either gate. The only row source is the ledger. They are collected by the standard suites (`vitest.config.ts` INCLUDE has `src/**` and `scripts/**/*.test.*`; the Python file sits under `analytics-service/tests/`). My own probes at HEAD: a planted TS file with an unbounded `trades` read and a `.limit(5000)` gave `UNBOUNDED` and `LIMIT_OVER_CAP rows=5000`; a planted Python file with an unbounded read, `.limit(50000)` and `.range(0, 9, "x")` (the positional embedded range) gave `UNACCOUNTED` for all three, and `.limit(10)` was accepted. |
| 4 | PROOF-01: every gate goes RED on pre-fix code or a neutered copy, is restored from a byte backup and goes GREEN, with the records verbatim in the SUMMARY | VERIFIED | `277-13-SUMMARY.md` records S1 and 14 TS arms on the real tree (A1, A2, A3, A3b, A4a-c, A5, A6, A11, A9, A7, A8, A8b). Each has the neuter edit, the command, the RED line, and `cp` back with `cmp` exit 0, then GREEN. `277-14-SUMMARY.md` records S1-py and 15 Python arms (14 RED on the live tree, A4c RED at its needle only because analytics-service has zero pk-only chains; the deviation is recorded and disclosed). The review rounds hardened the scanners afterwards. I re-probed the hardened scanners, and the test suites carry red needles for each hardening (embedded limit, `*` evaluation, variable scope, `PS` on time-driven tables, positional `range`). |

**Score:** 4/4 truths verified, 0 behavior-unverified.

### Gate outputs (all run by me at HEAD)

| Gate | Command | Result |
|------|---------|--------|
| TS census and scanner fixtures | `npx vitest run src/__tests__/unbounded-select-census.test.ts scripts/unbounded-select-census` | 2 files, 102 tests passed |
| TS live census report | `npx tsx scripts/unbounded-select-census/run.ts` | 82 findings, 0 `LIMIT_OVER_CAP`, equal to the 82 ledger rows. `--residuals` shows limit-at-cap 6, limit-unresolved 6, paginator 28, equal to `RESIDUAL_PINS`. |
| Python census | `analytics-service/`: `python -m pytest tests/test_unbounded_select_census.py -q` (venv277) | 82 passed. Live line: `files scanned=151 candidates=177 findings=49 (UNBOUNDED 49, LIMIT_OVER_CAP 0) accepted=128 ledger rows=49 residuals={'limit-at-cap': 6, 'limit-unresolved': 8}` |
| Strict mypy | `mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py` (the CI invocation, `ci.yml:4745`) | `Success: no issues found in 151 source files` |
| `npx tsc --noEmit` | | exit 0 |
| Phase-touched TS tests | `vitest run` over the 36 test files changed since base (35 collected by the default config) | 35 files passed, 1040 passed and 3 skipped |
| Phase-touched Python tests | `pytest -n 4` over 18 test files (paginate_277_05/06/07, fake_postgrest, cron, match, okx chain, position_reconstruction x3, portfolio, analytics_runner and others) | 811 passed |
| Plan artifacts and key links | `verify.artifacts` and `verify.key-links` over all 16 plans | All artifacts pass. One key link fails, 277-02's `test_unbounded_select_census.py` to `pending/277-05.txt`. That link points at the transitional mechanism that 277-14 deliberately removed, so it is superseded by design. |

### Lane-only specs (not run here; CI carries them)

- `src/__tests__/cleanup-ack-tokens-delete-count.test.ts` is the only phase spec on `vitest.local-stack.config.ts` (`npx vitest list --config vitest.local-stack.config.ts` lists its 3 tests). It proves the DELETE's exact count above `max_rows`, and that a plain read is cut at `max_rows`. It was listed but not executed here, because the local-stack lane cannot run on this machine. The route's own unit test (`route.test.ts`) passed in the 35-file run and covers the null-count fail-loud path.
- Python lane-dependent tests are skipped locally (104 skips in the 277-14 full run); the CI `python` job runs them against its private lane.
- Local-only noise, not this phase and identical at base: `src/lib/factsheet/compute.conventions.test.ts` snapshots and the macOS `ci-apt-bounded.contract` R4. Neither appeared in my subset runs, and neither file is touched by this phase.

### Required Artifacts

| Artifact | Status | Details |
|----------|--------|---------|
| `src/lib/read-all-pages.ts` | VERIFIED | Keyset (`readAllPages`) and offset (`readAllRanges`) readers. Empty-page stop, error-as-value, `maxPages` and `maxRows` with `truncated`. Imported by the cron routes, marketing page, `queries.ts`, `gdpr-export.ts` and others. |
| `scripts/unbounded-select-census/{scan,judge,policy,run}.ts` | VERIFIED | Real AST scanner with binder-symbol variable tracking, a judge with STALE, UNKNOWN CLASS, MALFORMED, ENTRY_COUNT, `NOT LEDGERABLE` and vacuity arms, and a policy with `TIME_DRIVEN_TABLES`. `run.ts` is read-only (it writes nothing). |
| `scripts/unbounded-select-census/ledger-ts.txt` and `ledger-py.txt` | VERIFIED | 82 and 49 rows. The class set is closed. Each row has a note. Counts match the live scans. |
| `analytics-service/tests/test_unbounded_select_census.py` | VERIFIED | Strict, no pending reader, 82 tests. |
| `analytics-service/tests/fake_postgrest.py` | VERIFIED | Extended with filters, negation and exact count; `test_fake_postgrest.py` passes. |

### Key Link Verification

| From | To | Status |
|------|----|--------|
| `sync-funding` and `reconcile-strategies` routes | `readAllPages` | WIRED |
| marketing `getSocialProofStats` | `readAllPages` | WIRED |
| `getPercentiles`, `getOwnRowPercentiles`, `getStrategiesByCategory`, `getPopulatedCategorySlugs`, `getAllocationEvents` | `readAllPages` | WIRED |
| `cleanup-ack-tokens` | `.delete({count:"exact"})` with a null-count fail-loud | WIRED |
| Python `cron_sync`, `match`, `job_worker`, `position_reconstruction` | `paginated_select` | WIRED |
| TS and Python census | the ledgers, strictly | WIRED |

### Data-Flow Trace (Level 4)

Every fixed read carries real PostgREST data. Each page factory builds a fresh chain from `.from(...)`, orders by `id` (or by a total order), and applies `gt` or `range`. A failed or empty-bodied page errors out instead of returning a prefix. No static fallback was found.

### Requirements Coverage

| Requirement | Status | Evidence |
|-------------|--------|----------|
| DEBT-04 | SATISFIED | Truths 1-4 above. `REQUIREMENTS.md` still shows DEBT-04 as Pending, and the `TODOS.md` entry deletion, CHANGELOG and VERSION are ship work. No orphaned requirement. |

### Anti-Patterns Found

| File | Pattern | Severity | Impact |
|------|---------|----------|--------|
| Added lines of the phase diff (`4001a44b2..HEAD`, src, scripts, analytics-service) | TBD, FIXME and XXX debt markers: 0 added | none | n/a |
| `src/lib/portfolio-exposure.ts:278,325` | An offset loop that stops on a short page, with `HOLDINGS_PAGE_SIZE = 1000` equal to `max_rows`. | Info | Pre-existing (untouched since base). It rests on the same accepted assumption as OQ4 (hosted `max_rows` equals the page size). It is a pinned `limit-unresolved` residual. |
| `analytics-service/services/job_worker.py` `_count_alerts` | `int(res.count or 0)` | Info | `head=True` with `count=exact` always returns a count, so this is not a defect today. |

### Open review items (recorded, not blocking)

`277-REVIEW-R2.md` found two MEDIUM items. Both are fixed at HEAD, but the two fixer commits (`ef00fc933`, `bdf0f9d38`) were not re-reviewed in a round 3.
- **R2-WR-01 (GDPR indirect export keeps a chunk-ordered subset):** fixed in `gdpr-export.ts`. Each chunk is read with the full cap, the aggregate is sorted globally and trimmed after every chunk, and there is no early exit. A two-chunk over-cap test asserts the exact kept ids (`gdpr-export.test.ts:1627`). The test passed in my run.
- **R2-WR-02 (Python positional embedded `range`):** fixed in `_embedded`. My probe confirms the planted `range(0, 9, "x")` is now UNBOUNDED.
- R2-IN-01..08 and SFH LOW-1..7 are LOW or INFO and recorded only, by repo rule. They include scanner alias and branch gaps, no TS/Python parity test for `TIME_DRIVEN_TABLES`, the `getPortfolioAlerts` null `triggered_at` comparator, and the 10,000 literal in the audit-log notice.

### Human Verification Required

None blocking. `cleanup-ack-tokens-delete-count.test.ts` must be green in CI's local-stack lane (it cannot run here).

### Gaps Summary

No gaps. All four ROADMAP success criteria hold in the code at HEAD. Both census gates are strict, have no pending mechanism, and I saw them go RED on planted new sites. The ledgers equal the live scans. All five gates were run green by me: the TS census, the Python census, strict mypy, tsc, and the phase-touched TS and Python suites. The phase leaves ship-time work: the `TODOS.md` entry deletion, the CHANGELOG entry, the VERSION bump, and the REQUIREMENTS and ROADMAP status updates.

---

_Verified: 2026-12-09_
_Verifier: Claude (gsd-verifier)_

## Delta after the verdict (orchestrator, 2026-12-09)

Commit `bcc1d50d8` (merged at `0548e50e0`) landed after the verdict sha. It changes only `src/lib/gdpr-export.ts` and its test.
- Once a table's indirect aggregate holds the cap, each later parent-id chunk filters to `lt` the last kept row's order column, so it reads only the rows that would displace kept ones.
- The in-memory comparator now compares numbers numerically (bigint `csv_daily_returns.id`).

This does not touch any success criterion; criterion 2 (bounded reads) gains a tighter bound. At `0548e50e0`:
- `npx vitest run src/__tests__/gdpr-export*.test.ts src/lib/read-all-pages.test.ts src/__tests__/unbounded-select-census.test.ts`: 7 files, 197 passed, 1 skipped.
- `npx tsc --noEmit`: exit 0.

The round-3 re-review covers the commit. The verdict above stands.
