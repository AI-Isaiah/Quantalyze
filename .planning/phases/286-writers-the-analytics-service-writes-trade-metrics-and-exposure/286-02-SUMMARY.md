---
phase: 286-writers-the-analytics-service-writes-trade-metrics-and-exposure
plan: 02
subsystem: factsheet-ui
tags: [factsheet, turnover, copy, panel-series, dead-code-removal]
requires: []
provides:
  - "Turnover figure copy that names peak gross exposure (subtitle, caption, unconditional drawn-chart note, legacy-rows line)"
  - "buildPanelSeries(exposureRaw, turnoverRaw) and PanelSeries without the approximation field"
affects: [286-04]
tech-stack:
  added: []
  patterns: ["delete dead plumbing end to end instead of leaving it flag-keyed"]
key-files:
  created: []
  modified:
    - "src/app/factsheet/[id]/v2/ExposureAndGreeksPanel.tsx"
    - "src/app/factsheet/[id]/v2/ExposureAndGreeksPanel.test.tsx"
    - "src/app/factsheet/[id]/v2/page.aum-gate.test.tsx"
    - "src/lib/factsheet/panel-series.ts"
    - "src/lib/factsheet/panel-series.test.ts"
    - "src/lib/factsheet/types.ts"
    - "src/lib/factsheet/fetch-and-build-payload.ts"
    - "src/lib/factsheet/fetch-and-build-payload.panels.test.ts"
    - "src/lib/factsheet/viewer-aum.ts"
    - "src/lib/factsheet/viewer-aum.test.ts"
    - "src/lib/types.ts"
key-decisions:
  - "Founder ruling Q1 (2026-12-14, 'Proxy + fix wording'): the turnover copy names peak gross exposure as the denominator."
  - "The flag-keyed note map, turnoverApproximationOf and the PanelSeries field are deleted end to end (the writer never sets account_balance_unavailable or no_linked_api_key again)."
  - "Payload cache key NOT bumped: a field is removed, no non-optional field is added (RESEARCH Q8)."
requirements-completed: [W-6]
status: complete
actuals:
  tokens: 7500
  tasks: 3
  commits: 3
plan_head_before: 255c6935931c4ade9fa8c002c71d18dfd31fda72
plan_head_after: dceb2686901d2e8960254c78164098b1e9659288
duration: about 25 min active (the wall clock is longer: the machine ran at load average 35 to 38 with other executors)
completed: 2026-12-15
---

# Phase 286 Plan 02: Turnover copy names peak gross exposure Summary

The Turnover figure now says what it is divided by: its subtitle ("Daily turnover as a percent of peak gross exposure."), its caption ("Latest {day}: {pct} of peak gross exposure."), a note shown exactly while the chart is drawn, and the legacy-rows say-why line all name peak gross exposure. The dead approximation plumbing (flag-keyed note map, reader, `PanelSeries` field, `dqf` parameter) is deleted end to end.

## Commits

| Task | Commit | What |
|---|---|---|
| 1 (tracer) | `b5081e724` | Copy: subtitle, caption, `TURNOVER_DENOMINATOR_NOTE`, `TURNOVER_WHY.legacy_rows`; arms for drawn, absent, too-few-points, read-failed |
| 2 | `699cb7071` | `buildPanelSeries(exposureRaw, turnoverRaw)`; `PanelSeries` without the field; `resolvePanelSeries(supabase, id)` |
| 3 | `dceb26869` | Fixtures and comments in four test files, `viewer-aum.ts`, `src/lib/types.ts` `csv_source` note |

## Decisions recorded

- **Plumbing deleted, not left dormant.** `TURNOVER_APPROXIMATION` (map), `turnoverApproximationOf`, the third `buildPanelSeries` parameter, `PanelSeries.turnoverApproximation` and `resolvePanelSeries`'s `dqf` parameter are gone. `_mark_complete` rebuilds `data_quality_flags` wholesale, so the two flags cannot be set again. `dqf` itself is still used elsewhere in `buildFromResolved` (the USD view), so only the parameter went.
- **Cache key not bumped.** `git diff --quiet "$(git merge-base HEAD origin/main)" -- "src/app/factsheet/[id]/v2/page.tsx"` exits 0 (also exits 0 against the plan base `255c69359`). A cached entry that still carries the removed field is read by code that ignores it.
- **Visual:** DESIGN.md read; nothing visual changes. The same `<p className="text-micro italic text-text-muted">` element and the same `FigureHeader` subtitle slot carry the new words, and the note moved from "only when a flag is set" to "whenever `last` is set" (a drawn chart).
- **Next.js docs (AGENTS.md):** this plan touches no Next API, only strings and types in a client component and pure helpers. Nothing under `node_modules/next/dist/docs/` was needed.
- **Left for the post-ship update (recorded by plan 286-04, not edited here):** the `283-UI-SPEC.md` copy-table rows for the subtitle, caption and the two approximation sentences.

## Step 0 baseline (HEAD `255c69359`, before any edit)

- `npm ci`: installed 1002 packages, completed without error (`added 1002 packages in 2m`); no tracked file changed. (My shell printed an empty `PIPESTATUS` slot, so the line is the npm summary rather than a numeric exit; `git status` was clean afterwards and `node_modules` had 716 entries.)
- `npm run typecheck`: exit 0, no `error TS` line.
- Task 3 vitest command, first run (machine at load average ~35, default 5 s timeout): `Test Files  6 failed | 76 passed (82)`, `Tests  40 failed | 2046 passed (2086)`. Those 40 are load timeouts plus the two snapshot failures below. NOT a usable baseline.
- Same command re-run with the JSON reporter: **3 failed | 2083 passed (2086)**. The three failing ids at HEAD:
  1. `src/lib/factsheet/compute.conventions.test.ts` "compute() with no conventions argument is byte-identical to the pre-change compute() (D-36, W1, FROZEN) fixture B: a series with zero-return days" (inline snapshot mismatch)
  2. same file, "... fixture C: a series with interior calendar gaps" (inline snapshot mismatch)
  3. `ExposureAndGreeksPanel.test.tsx` "Benchmark greeks: the strip's basis suppression Mark-to-market with no MTM bundle ..." (`Test timed out in 5000ms`, a load flake: it passes in isolation)

## Final gate readings (HEAD `dceb26869`)

- `npm run typecheck`: exit 0, no output lines.
- `npx eslint --no-cache` on the six listed source files: exit 0, no output.
- Task 3 vitest command (`--testTimeout=60000`, JSON reporter): `2086` tests, `2084 passed`, `2 failed`; `81 of 82` files passed. The two failures are exactly baseline failures 1 and 2 (the `compute.conventions` snapshots, untouched by this plan). The baseline's timeout flake did not recur. No failure that was not failing at the baseline; the count of passed files (81) is at least the baseline's (the baseline run in the JSON pass had the same 82 files with failures in 2 files plus the timeout file).
- Per-task gate commands (all `--testTimeout=60000`; see Deviations):
  - Task 1: `Test Files  2 passed (2)`, `Tests  65 passed (65)`
  - Task 2: `Test Files  3 passed (3)`, `Tests  201 passed (201)`
- Acceptance greps:
  - `grep -a -c 'peak gross exposure' "src/app/factsheet/[id]/v2/ExposureAndGreeksPanel.tsx"` = 3 (HEAD 0)
  - `grep -a -c 'of NAV'` on that file = 0 (HEAD 2)
  - `grep -a -c 'not a percent of peak gross exposure' src/lib/factsheet/panel-series.ts` = 1 (HEAD 0)
  - `grep -a -c 'turnoverApproximationOf' src/lib/factsheet/panel-series.ts` = 0 (HEAD 2)
  - `grep -a -c 'account_balance_unavailable' src/lib/factsheet/types.ts` = 0 (HEAD 1)
  - `grep -a -c 'resolvePanelSeries(supabase, id)' src/lib/factsheet/fetch-and-build-payload.ts` = 1 (HEAD 0)

## Deletion gate readings (RED and GREEN)

`git grep -c 'turnoverApproximation' -- src` (and the NAV grep) at three points:

| Point | `turnoverApproximation` | `of NAV` / `percent-of-NAV` in src/lib/factsheet + src/app/factsheet |
|---|---|---|
| Plan base `255c69359` (RED) | exit 0, 21 matching lines in 8 files | 10 matching lines |
| After Task 2 `699cb7071`, before Task 3 (RED, fixtures still list the field) | exit 0, 11 matching lines in 3 files (`ExposureAndGreeksPanel.test.tsx` x8, `page.aum-gate.test.tsx` x1, `viewer-aum.test.ts` x2) | 3 matching lines |
| Final `dceb26869` (GREEN) | exit 1, no match | exit 1, no match |

The mid-state row doubles as the guard-mutation reading the plan names: a fixture left carrying the field makes the gate exit 0.

## PROOF-01 records

Method: `cp` the file to a backup in the scratchpad, apply the neuter with a one-shot replace, run the named vitest files (`--testTimeout=60000`), `cp` back, `cmp` the backup against the file, rerun. Never git checkout, restore or stash. Helper: `neuter.sh` in the session scratchpad; each block below is its verbatim output.

### Step 1 RED (Task 1, pre-fix code, new arms against HEAD source)

Command: `npx vitest run src/lib/factsheet/panel-series.test.ts "src/app/factsheet/[id]/v2/ExposureAndGreeksPanel.test.tsx"`

```
 × TURNOVER_WHY maps every cause, csv included 6ms
 × draws from 0.0% with a subtitle, a caption and a note that all name peak gross exposure, whatever the flags say 490ms
 Test Files  2 failed (2)
      Tests  2 failed | 63 passed (65)
```

GREEN after the source edit: `Test Files  2 passed (2)`, `Tests  65 passed (65)` (first attempts at default timeout hit load-timeout flakes in unrelated arms of the panel test; see Deviations).

### P1-A (subtitle put back to the pre-phase wording)

Edit (`ExposureAndGreeksPanel.tsx` line 352): `subtitle="Daily turnover as a percent of peak gross exposure."` to `subtitle="Daily turnover as a percent of NAV."`

```
× draws from 0.0% with a subtitle, a caption and a note that all name peak gross exposure, whatever the flags say 1540ms
 FAIL  |jsdom| src/app/factsheet/[id]/v2/ExposureAndGreeksPanel.test.tsx > Turnover: a static chart from zero > draws from 0.0% with a subtitle, a caption and a note that all name peak gross exposure, whatever the flags say
 Test Files  1 failed (1)
      Tests  1 failed | 39 passed (40)
cmp restore OK (P1-A)
 Test Files  1 passed (1)
      Tests  40 passed (40)
```

### P1-B (note only when the old approximation field is non-null)

Edit (line 353): `{last ? <p ...>{TURNOVER_DENOMINATOR_NOTE}</p> : null}` to `{last && payload.panelSeries?.turnoverApproximation ? <p ...>...</p> : null}`

```
× draws from 0.0% with a subtitle, a caption and a note that all name peak gross exposure, whatever the flags say 2089ms
 FAIL  |jsdom| src/app/factsheet/[id]/v2/ExposureAndGreeksPanel.test.tsx > Turnover: a static chart from zero > draws from 0.0% with a subtitle, a caption and a note that all name peak gross exposure, whatever the flags say
 Test Files  1 failed (1)
      Tests  1 failed | 39 passed (40)
cmp restore OK (P1-B)
 Test Files  1 passed (1)
      Tests  40 passed (40)
```

### P1-C (note rendered outside the drawn-chart condition)

Edit (line 353): `{last ? <p ...>{TURNOVER_DENOMINATOR_NOTE}</p> : null}` to the bare `<p ...>{TURNOVER_DENOMINATOR_NOTE}</p>`

```
× an absent turnover series shows its cause and no approximation note 1682ms
× a series with too few points shows its own line and no approximation note 1497ms
× a failed read shows its own line and no approximation note 1603ms
 FAIL  |jsdom| ... > Turnover: a static chart from zero > an absent turnover series shows its cause and no approximation note
 FAIL  |jsdom| ... > Turnover: a static chart from zero > a series with too few points shows its own line and no approximation note
 FAIL  |jsdom| ... > Turnover: a static chart from zero > a failed read shows its own line and no approximation note
 Test Files  1 failed (1)
      Tests  3 failed | 37 passed (40)
cmp restore OK (P1-C)
 Test Files  1 passed (1)
      Tests  40 passed (40)
```

### P1-D (legacy-rows line put back to the pre-phase sentence)

Edit (`panel-series.ts` line 153): `are not a percent of peak gross exposure, so they are not shown.` to `are not on a percent-of-NAV scale, so they are not shown.`

```
× TURNOVER_WHY maps every cause, csv included 12ms
 FAIL  |jsdom| src/lib/factsheet/panel-series.test.ts > copy maps: the deleted panel's sentences, verbatim, one per cause > TURNOVER_WHY maps every cause, csv included
 Test Files  1 failed (1)
      Tests  1 failed | 24 passed (25)
cmp restore OK (P1-D)
 Test Files  1 passed (1)
      Tests  25 passed (25)
```

### Task 2 Step 1 RED (new builder and payload arms against the pre-deletion source)

Command: `npx vitest run src/lib/factsheet/panel-series.test.ts src/lib/factsheet/fetch-and-build-payload.panels.test.ts src/lib/factsheet/fetch-and-build-payload.test.ts`

```
 × takes two arguments and returns exposure and turnover, no data-quality-flag field 9ms
 × an API row with 3 valid exposure points and no turnover row builds present exposure and an absent not_stored turnover 25ms
 Test Files  2 failed | 1 passed (3)
      Tests  2 failed | 199 passed (201)
```

GREEN after the deletion: `Test Files  3 passed (3)`, `Tests  201 passed (201)`.

### P2-A (third key re-added to the builder's return)

Edit (`panel-series.ts`, end of `buildPanelSeries`): add `turnoverApproximation: null,` to the returned object and cast `as unknown as PanelSeries`.

```
× takes two arguments and returns exposure and turnover, no data-quality-flag field 9ms
× an API row with 3 valid exposure points and no turnover row builds present exposure and an absent not_stored turnover 22ms
 FAIL  |jsdom| src/lib/factsheet/fetch-and-build-payload.panels.test.ts > 283-03: ... > an API row with 3 valid exposure points and no turnover row builds present exposure and an absent not_stored turnover
 FAIL  |jsdom| src/lib/factsheet/panel-series.test.ts > buildPanelSeries: the two stored payloads are the only inputs > takes two arguments and returns exposure and turnover, no data-quality-flag field
 Test Files  2 failed (2)
      Tests  2 failed | 36 passed (38)
cmp restore OK (P2-A)
 Test Files  2 passed (2)
      Tests  38 passed (38)
```

## Deviations from Plan

**1. [Rule 3 - Blocking] vitest gates run with `--testTimeout=60000`.** Found during: Task 1 Step 0 and every later gate. The machine carried a load average of 35 to 38 from parallel executors, and the default 5 s per-test timeout failed heavy `ExposureAndGreeksPanel.test.tsx` greeks arms at random (a different arm on each run; each passes in isolation). The first baseline run had 40 failures, all load timeouts plus the two pre-existing snapshot mismatches. The plan's literal commands are otherwise unchanged. No test was skipped.

**2. [Rule 1 - Bug in my own test] NBSP in the caption assertion.** Found during: Task 1 Step 2. The caption `formatCloseDay` emits U+00A0 after "Mar" and after "12,"; my rewritten expectation used ASCII spaces, so the GREEN run failed with two visually identical strings. Fixed by writing ` ` in the expectation (the pre-phase test string carried the same NBSP bytes). Folded into commit `b5081e724`.

**Not a deviation, recorded for the verifier:** the builder arm asserts `buildPanelSeries.length === 2`, which pins the parameter count. It is deliberate: it is what fails if a third parameter returns, independent of the return keys.

**Total deviations:** 2 auto-fixed (1 environment/blocking, 1 self-inflicted test bug). **Impact:** none on scope or outcome.

## Issues Encountered

- Two `compute.conventions.test.ts` inline-snapshot mismatches exist at the plan base and are unchanged by this plan (out of scope; not booked here). They are in the baseline list above.
- `ExposureAndGreeksPanel.test.tsx` has load-sensitive arms under the default 5 s timeout (see Deviation 1). Not fixed (out of scope).

## Known Stubs

None.

## Threat Flags

None. The change adds no network endpoint, auth path or file access; it removes a payload field and rewords copy. T-286-06 is mitigated by the draws arm (neuters P1-A, P1-B each turn it RED).

## Self-Check: PASSED

- Commits `b5081e724`, `699cb7071`, `dceb26869` are ancestors of HEAD.
- Eleven files changed, all inside the plan's `files_modified` list.
- STATE.md and ROADMAP.md untouched.
