---
phase: 246-alertreaders-every-alert-reader-sees-every-row-reports-its-o
plan: 08
subsystem: prod-prober freshness arm (strategy-mode series)
tags: [prod-prober, freshness, strategy-mode, founder-rule, rule-strat, strat-arm]
status: complete

requires:
  - phase: 246
    provides: plan 06's run.mjs and wiring-pin edits (SELF_TEST_SCENARIOS was 122)
provides:
  - "FRESHNESS_STRATEGIES_SQL, parseFreshnessStrategyRows, judgeFreshnessStrategies: strategy-mode freshness under the founder rule"
  - "freshness-stale with subject strategy#<tag>; measure-fail on subject freshness strategies"
affects: [246-11]

actuals:
  tokens: 6137
  tasks: 3
  commits: 2
plan_head_before: c45ea9933a9e1c3440eb2a76cbff756f99e485e6
plan_head_after: 6795bd6b4f67ba6f7b3b1bbae770eb956e62c46f

tech-stack:
  added: []
  patterns:
    - "the key pass returns the set of key tags it raised freshness-stale for; the strategy step always runs after it with that set, so nothing pages twice and a key-pass early return cannot hide it"
    - "tags (md5-8), days and counts only leave the database and reach the public issue"

key-files:
  created:
    - scripts/prod-prober/fixtures/freshness/strategy-trails-key.json
  modified:
    - scripts/prod-prober/arms/freshness.mjs
    - scripts/prod-prober/run.mjs
    - src/__tests__/prod-prober-wiring.test.ts

key-decisions:
  - "Suppression is by key tag only: a key that is covered (stated days or anchor reason) is not in the stale set and does not suppress its strategies."
  - "Judged for the unjudged guard is fresh + stale + suppressed; a strategy counted no_strategy_series or no_key_series is not judged."

requirements-completed: [233-STRATEGY-FRESHNESS-UNWATCHED]

duration: 35min
completed: 2026-12-01
---

# Phase 246 Plan 08: the freshness arm judges strategy-mode series against their key Summary

The prober's freshness arm now also judges strategy-mode return series under the founder's rule. A non-archived strategy with an api key raises `freshness-stale` on subject `strategy#<tag>` when its newest strategy-mode day trails its key's newest key-mode day by more than `FRESHNESS_BOUND_DAYS` (2); a trail of exactly 2 stays fresh. A strategy whose key raised `freshness-stale` in the same run is counted `suppressed_by_key`, not paged; a strategy with no strategy-mode series or whose key has no key-mode series is counted, not paged. An empty strategy read, a read that cannot run, a malformed row, a scope count that disagrees with the rows, or a run in which no in-scope strategy was judged is a `measure-fail` on `freshness strategies`.

**Founder ruling (2026-12-01, RULE-STRAT), verbatim from CONTEXT:** "a non-archived strategy with an api key pages freshness-stale (strategy tag) when its newest strategy-mode day trails its key's newest key-mode day by more than FRESHNESS_BOUND_DAYS (2); same prober freshness arm; nothing pages twice."

**PROD reading (CONTEXT, 2026-12-01):** all 13 such strategies matched their key's newest day, so the rule pages nothing today. Nothing was read from PROD by this plan; the prober ran in `--self-test` mode only.

**TODOS entry this plan closes:** `[233-STRATEGY-FRESHNESS-UNWATCHED]` (deleted by the orchestrator at ship, not by this plan).

## Commits

| Task | Commit | Message |
|------|--------|---------|
| 1 (tracer) | b345f2c80 | feat(246-08): freshness judges strategy-mode series against their key under the founder rule |
| 2 | 6795bd6b4 | test(246-08): strategy freshness boundary, suppression and unjudged guards |
| 3 | (this file) | docs only; PROOF ran on scratch backups, no code change |

## RED first (Task 1)

The red fixture `strategy-trails-key.json` and its `red` registration landed before any implementation. Self-test, verbatim:

```
SELF-TEST FAIL: strategy-trails-key.json exits 1 (got 0)
```

After the implementation: `=== SELF-TEST 41/123: freshness-stale fires on strategy-trails-key.json, and NOTHING else does ===` with every line `ok`.

## PROOF (Task 3)

Backup: `cp scripts/prod-prober/arms/freshness.mjs <scratchpad>/246/08/freshness.mjs.bak`. For each row the neuter was applied, the self-test run (exit 1), the first failing line copied, the file restored by `cp` from the backup, `cmp` printed, the self-test re-run.

| Neuter | What it did | First failing line (verbatim) | After restore |
|--------|-------------|-------------------------------|---------------|
| N1 | strategy judge compares `gap < FRESHNESS_BOUND_DAYS` instead of `<=` (gap 2 pages) | `SELF-TEST FAIL: exactly one defect (got freshness-stale, freshness-stale)` in `=== SELF-TEST 69/131: freshness strategies: a trail of exactly the bound is fresh and bound plus one pages strategy#<tag> (the boundary pair) ===` | `cmp=0`, `=== SELF-TEST PASSED: 131/131 scenarios, every arm's kinds fired on their own fixtures and nowhere else ===` |
| N2 | `if (staleKeyTags.has(r.keyTag))` replaced by `if (false)` (suppression ignored) | `SELF-TEST FAIL: exactly one defect (got freshness-stale binance#eeee0001, freshness-stale strategy#a1a1a003)` (scenario b, two pages for one fault) | `cmp=0`, `=== SELF-TEST PASSED: 131/131 scenarios, every arm's kinds fired on their own fixtures and nowhere else ===` |
| N3 | `if (judged === 0)` guard replaced by `if (false)` (all-unjudged guard dropped) | `SELF-TEST FAIL: all strategies unjudged: exits 1 (got 0)` (scenario e) | `cmp=0`, `=== SELF-TEST PASSED: 131/131 scenarios, every arm's kinds fired on their own fixtures and nowhere else ===` |
| N4 | the key pass's scope-read early return yields `null` and `run` returns on it (the old shape: strategy step skipped after an early return) | `SELF-TEST FAIL: scope psql failure: only the scope and strategy reads were issued (got 1 seam call(s))` (the existing scope-failure scenario, which now counts the strategy read) and, further down, `SELF-TEST FAIL: exactly two defects (got measure-fail freshness scope)` in `=== SELF-TEST 76/131: freshness strategies: the key-mode scope read failing still runs the strategy step, so a trailing strategy pages beside the scope measure-fail ===` (scenario h) | `cmp=0`, `=== SELF-TEST PASSED: 131/131 scenarios, every arm's kinds fired on their own fixtures and nowhere else ===` |

Scenario (h), the one the plan named for N4, fails under N4 as expected; the earlier-numbered scope-failure scenario also fails, which is the same defect seen by a second pin.

## Final suite

- `node scripts/prod-prober/run.mjs --self-test`: `ok — the counted scenario set is complete: 131 header(s) printed, SELF_TEST_SCENARIOS is 131` and `=== SELF-TEST PASSED: 131/131 scenarios, every arm's kinds fired on their own fixtures and nowhere else ===`. Count 122 -> 131: one from the red fixture (122 -> 123) and eight hand scenarios (123 -> 131).
- `npx vitest run src/__tests__/prod-prober-wiring.test.ts`: 131 passed.
- `npx eslint src/__tests__/prod-prober-wiring.test.ts`: clean.
- Every vitest file importing from `scripts/prod-prober/` (run file by file; passing them together exits "No test files found" because the config splits them across the jsdom and node projects): accounttruth-census 54, computed-at-reader-census 17, gitleaks-allowlist 21 passed and 1 skipped, lint-app-guc 65, prod-prober-incident 17, prod-prober-wiring 131, readmit-exhaustion-predicate-parity 4. All pass. The one skip is `gitleaks-allowlist`'s `it.skipIf(!HAS_GITLEAKS)` (the gitleaks binary is absent in this environment); it is not related to this plan and was not touched.
- Acceptance counts: `FRESHNESS_STRATEGIES_SQL` export 1; `O6` in freshness.mjs 0; `public.strategies` in run.mjs at least 1; self-test lines containing `strategy#` 7; `freshness strategies` 11; `suppressed_by_key=1` 2.

## What changed

- `freshness.mjs`: header bullet "not built" replaced by a STRATEGY MODE section with the ruling's date; `FRESHNESS_STRATEGIES_SQL` (five columns: strategy tag, key tag, key newest day text, strategy newest day text, `count(*) OVER ()`; WITH statement, nothing cast to date, md5-8 tags only); `parseFreshnessStrategyRows` (strict, static error text naming ordinal and column); `judgeFreshnessStrategies` (pure); `run` split into `runKeyPass` (returns the stale key tag set, empty on any early return) and `runStrategyStep` (always awaited); the single `freshness-stale` remedy covers both modes and names the manual reads for each, never a backfill by hand.
- `run.mjs`: `FRESHNESS_GREEN_DEFAULT.strategies` (one fresh strategy, key tag distinct from the default key row); a `fixtureSql` branch on `public.strategies` before the `csv_daily_returns`/`compute_jobs` branch (honours `strategies`, `strategiesScope`, `strategiesMeasureFail`); the freshness `greenSeamCalls` 2 -> 3; eight hand scenarios; `SELF_TEST_SCENARIOS` 122 -> 131.
- `prod-prober-wiring.test.ts`: the `SELF_TEST_SCENARIOS` pin and two dated comment lines naming plan 08.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] two existing freshness scenarios counted the key pass's seam calls**
- **Found during:** Task 1
- **Issue:** "no terminal day" and "scope psql failure" asserted exactly one freshness seam call, which was true only while the key pass returned early and nothing followed. The strategy step now always issues its read after every key-pass early return (a locked requirement of this plan), so the count is 2.
- **Fix:** both assertions now expect 2 with a comment; the per-key read is still asserted never issued. Moved, not weakened: the scope-failure scenario is also the N4 pin.
- **Files modified:** `scripts/prod-prober/run.mjs`
- **Commit:** b345f2c80

**2. [Process note] the plan's branch-wide scope guard exits 1 for earlier plans' files**
- `git diff --quiet "$(git merge-base HEAD origin/main)" -- supabase analytics-service scripts/prod-prober/cron-manifest.json TODOS.md CHANGELOG.md VERSION package.json` exits 1 on this branch because earlier plans on this branch changed `analytics-service` and `supabase/tests`. The same command bounded to this plan (`git diff --quiet c45ea9933 -- <same paths>`) exits 0; the plan changed exactly four files, all prober-scope. `cron-manifest.json` is untouched.

## Known Stubs

None.

## Threat Flags

None. The new statement is SELECT-only and returns md5-8 tags and day text; defect details carry tags, days, the gap and the bound only.

## Self-Check: PASSED

- FOUND: scripts/prod-prober/fixtures/freshness/strategy-trails-key.json
- FOUND commits: b345f2c80, 6795bd6b4
- STATE.md and ROADMAP.md not modified.
