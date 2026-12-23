---
phase: 308-truepanels
plan: 04
status: complete
requirements-completed: [PROOF-01]
---

# Phase 308 Plan 04: benchmark figures over the headline's days (PR #1597, HELD until 155.2 passes)

Built and reviewed, not merged. Beta examples on MT5 strategies, measured 2026-12-22: 0.115 to 0.397, 0.174 to 0.227, 0.146 to 0.190, 0.154 to 0.201. No published strategy has a break.

## PROOF-01, overview
Every neuter was made on a byte copy, restored with `cp`, and `cmp` was silent. The rules added in review:

| Neuter | RED line, named arm first |
|---|---|
| `marksCoveredFrom` not read | the first pair of a headline span after a break, beta 0.9625 instead of 0.75, 1 failed, 16 passed |
| the anchor before the covered days dropped | spans the days the marks cover, beta 0.8648 instead of 0.75, 1 failed, 17 passed |
| the pair kept behind a later guard day | is left out when a guard day after the marks began hides which days are covered, 1 failed, 17 passed |
| the last tiny-base day ignored | starts after the last tiny-base day, 1 failed, 18 passed |

The build's own neuters all went RED; 1,118 vitest and 365 pytest tests passed. 17 tests in `test_metrics.py` fail locally with and without the change (local quantstats differs from the pin) and pass in CI.

## PROOF-01, verbatim
Each edit was made on a file with a byte copy beside it. The file was put back with `cp` and `cmp` was silent. Long lines are cut where the log cut them.

**P1 scalars on headline (analytics-service/services/metrics.py)**
```
edit:    if _chain_broken else None\n    )\n    # D-02 => if False else None\n    )\n    # D-02
command: cd analytics-service && python -m pytest -q -p no:cacheprovider tests/test_headline_benchmark_span.py tests/test_benchalign.py
RED:     E       AssertionError: assert None == '2025-04-12'
RED:     1 failed, 32 passed, 28 warnings in 6.19s
```

**P1b rolling corr whole (analytics-service/services/metrics.py)**
```
edit:                    else _benchmark_pair(returns, benchmark_returns, tiny_base_days)\n =>                 else (aligned_returns, aligned_benchmark)\n
command: cd analytics-service && python -m pytest -q -p no:cacheprovider tests/test_headline_benchmark_span.py
RED:     1 failed, 3 passed in 5.61s
```

**P1c r_squared since (analytics-service/services/metrics.py)**
```
edit:    tiny_base_days, _benchmark_since\n    )\n    metrics_json.update => tiny_base_days, None\n    )\n    metrics_json.update
command: cd analytics-service && python -m pytest -q -p no:cacheprovider tests/test_headline_benchmark_span.py
RED:     E       assert 0.7547919401837041 == 0.98 ± 1.0e-09
RED:     1 failed, 3 passed in 5.42s
```

**P3 tiny unpaired (analytics-service/services/metrics.py)**
```
edit:        if tiny_base_days:\n        tiny = =>     if False:\n        tiny =
command: cd analytics-service && python -m pytest -q -p no:cacheprovider tests/test_headline_benchmark_span.py
RED:     E       AssertionError: assert np.False_
RED:     2 failed, 2 passed in 5.29s
```

**P3 rolling greeks (analytics-service/services/metrics.py)**
```
edit:    _benchmark_pair(returns, benchmark, tiny_base_days)\n        aligned_n => _benchmark_pair(returns, benchmark)\n        aligned_n
command: cd analytics-service && python -m pytest -q -p no:cacheprovider tests/test_headline_benchmark_span.py
RED:     E       AssertionError: assert 2 == 1
RED:     1 failed, 3 passed in 5.21s
```

**P3 runner wiring (analytics-service/services/analytics_runner.py)**
```
edit:    tiny_base_days=_navmtm.tiny_base_days,\n            ) => tiny_base_days=None,\n            )
command: cd analytics-service && python -m pytest -q -p no:cacheprovider tests/test_tiny_base_runner.py
RED:     E       assert -0.057970339756973695 == 2.0 ± 1.0e-09
RED:     1 failed, 10 passed in 5.35s
```

**P3 composite wiring (analytics-service/services/job_worker.py)**
```
edit:                tiny_base_days=_mark_summary.tiny_base_days,\n        )\n    except =>             tiny_base_days=None,\n        )\n    except
command: cd analytics-service && python -m pytest -q -p no:cacheprovider tests/test_nav_marks_composite.py
RED:     E       AssertionError: assert None == ('2026-03-03', '2026-03-04')
RED:     1 failed, 27 passed in 6.21s
```

**T2 joint span (src/lib/factsheet/comparator-block.ts)**
```
edit:    spanStart != null ? pairedIdx.filter(i => dates[i] >= spanStart) : pairedIdx => pairedIdx
command: npx vitest run src/lib/factsheet/comparator-block.headline-span.test.ts --maxWorkers=2
RED:     AssertionError: expected -0.6869565217391301 to be close to 1.4, received difference is 2.08695652173913, but expected 5e-11
RED:     Tests  3 failed | 9 passed (12)
```

**T3 align rule (src/lib/factsheet/align.ts)**
```
edit:        if (tinyBaseDays.some((d) => d > prev && d < cur)) continue;\n => (removed)
command: npx vitest run src/lib/factsheet/align.test.ts --maxWorkers=2
RED:     AssertionError: expected [ true, true, true ] to deeply equal [ true, false, true ]
RED:     Tests  1 failed | 22 passed (23)
```

**T3 cash wiring (src/lib/factsheet/build-payload.ts)**
```
edit:        tinyBaseDays: opts?.dataQuality?.tinyBaseDays,\n => (removed)
command: npx vitest run src/app/factsheet/[id]/v2/basis-context.window.test.tsx src/lib/factsheet/allocator-portfolio-payload.test.ts --maxWorkers=2
RED:     AssertionError: expected 28 to be 27 // Object.is equality
RED:     Tests  2 failed | 64 passed (66)
```

**T3 mtm+smoothed wiring (src/lib/factsheet/build-payload.ts)**
```
edit:              tinyBaseDays: opts.dataQuality?.tinyBaseDays,\n => (removed)
command: npx vitest run src/app/factsheet/[id]/v2/basis-context.window.test.tsx --maxWorkers=2
RED:     AssertionError: mtm: expected 0.788615416564966 to be close to 2, received difference is 1.2113845834350339, but expected 5e-9
RED:     Tests  1 failed | 14 passed (15)
```

**T3 range wiring (src/app/factsheet/[id]/v2/basis-context.tsx)**
```
edit:        tinyBaseDays: view.dataQuality?.tinyBaseDays,\n => (removed)
command: npx vitest run src/app/factsheet/[id]/v2/basis-context.window.test.tsx --maxWorkers=2
RED:     AssertionError: range: expected 0.5855440878943292 to be close to 2, received difference is 1.4144559121056708, but expected 5e-9
RED:     Tests  1 failed | 14 passed (15)
```

**T3 allocator wiring (src/lib/factsheet/allocator-portfolio-payload.ts)**
```
edit:    ...(hasTinyBaseDays ? { dataQuality: { composite: false, tinyBaseDays } } : {}), => (removed)
command: npx vitest run src/lib/factsheet/allocator-portfolio-payload.test.ts --maxWorkers=2
RED:     AssertionError: expected undefined to deeply equal { composite: false, …(1) }
RED:     Tests  4 failed | 47 passed (51)
```

**T4 span noun (src/lib/factsheet/joint.ts)**
```
edit:    block.summarySince !== undefined ? "span" : "record" => "record"
command: npx vitest run src/app/factsheet/[id]/v2/benchmark-joint-state.test.ts --maxWorkers=2
RED:     AssertionError: expected 'Alpha, beta, information ratio and ca…' to be 'Alpha, beta, information ratio and ca…' // Object.is equality
RED:     Tests  1 failed | 18 passed (19)
```

**T4 strip copy (src/app/factsheet/[id]/v2/MetricsColumn.tsx)**
```
edit:    Every figure in this strip covers only that span; => Every figure in this strip except α and IR covers only that span;
command: npx vitest run src/app/factsheet/[id]/v2/FactsheetView.headline-coverage.test.tsx --maxWorkers=2
RED:     AssertionError: expected [] to have a length of 1 but got +0
RED:     Tests  8 failed | 198 passed (206)
```

**T5 cache key (src/app/factsheet/[id]/v2/page.tsx)**
```
edit:    ["factsheet-v2-payload-v38" => ["factsheet-v2-payload-v35"
command: npx vitest run src/app/factsheet/[id]/v2/page.public-cache-key.test.tsx --maxWorkers=2
RED:     AssertionError: expected [ Array(1) ] to deeply equal [ Array(1) ]
RED:     Tests  4 failed | 21 passed (25)
```

**H1 own-day span (src/lib/factsheet/build-payload.ts)**
```
edit:    alignComparators(dates.filter((d) => d >= from), args.benchmarkPrices, args.tinyBaseDays) : null => (() => { const k = dates.findIndex((d) => d >= from); const cut = (x: CoveredAlignment) => ({ ...x, returns: x.returns.slice(k), paired: x.paired.slice(k), oneDay: x.oneDay.slice(k) }); return { btc: al.btc && cut(al.btc), spx: cut(al.spx) }; })() : null
command: npx vitest run src/app/factsheet/[id]/v2/basis-context.window.test.tsx --maxWorkers=2
RED:     AssertionError: expected 0.05640373569518147 to be close to 1.4, received difference is 1.3435962643048185, but expected 5e-9
RED:     Tests  2 failed | 16 passed (18)
```

**M1 pairing (src/app/(dashboard)/allocations/lib/scenario-benchmark.ts)**
```
edit:        COMPARATOR_CALENDARS.btc,\n    tinyBaseDays,\n =>     COMPARATOR_CALENDARS.btc,\n
command: npx vitest run src/app/(dashboard)/allocations/lib/scenario-benchmark.pairing.test.ts --maxWorkers=2
RED:     AssertionError: expected [ '2025-03-04', '2025-03-06', …(1) ] to deeply equal [ '2025-03-04', '2025-03-07' ]
RED:     Tests  1 failed | 13 passed (14)
```

**M1 stress (src/app/(dashboard)/allocations/lib/scenario-stress.ts)**
```
edit:    btcCloses, undefined, opts?.tinyBaseDays) => btcCloses)
command: npx vitest run src/app/(dashboard)/allocations/lib/scenario-stress.test.ts --maxWorkers=2
RED:     AssertionError: expected 0.6166314971551763 to be close to 2, received difference is 1.3833685028448237, but expected 5e-9
RED:     Tests  1 failed | 20 passed (21)
```

**M1 bench section (src/app/(dashboard)/allocations/components/ScenarioBenchmarkSection.tsx)**
```
edit:    computeScenarioBenchmark(portfolioDaily, btc, periodsPerYear, tinyBaseDays) => computeScenarioBenchmark(portfolioDaily, btc, periodsPerYear)
command: npx vitest run src/app/(dashboard)/allocations/components/ScenarioBenchmarkSection.test.tsx --maxWorkers=2
RED:     AssertionError: expected '0.72' to be '2.00' // Object.is equality
RED:     Tests  1 failed | 18 passed (19)
```

**M1 stress section (src/app/(dashboard)/allocations/components/StressVarSection.tsx)**
```
edit:    shock: Number(shockId), tinyBaseDays } => shock: Number(shockId) }
command: npx vitest run src/app/(dashboard)/allocations/components/StressVarSection.test.tsx --maxWorkers=2
RED:     AssertionError: expected '-22.92%' to match /60\.00%/
RED:     Tests  1 failed | 13 passed (14)
```

**M1 composer (src/app/(dashboard)/allocations/components/ScenarioComposer.tsx)**
```
edit:              tinyBaseDays={blendTinyBaseDays}\n => (removed)
command: npx vitest run src/app/(dashboard)/allocations/components/ScenarioComposer.test.tsx -t reach the engine as the leg --maxWorkers=2
RED:     AssertionError: expected { benchmark: undefined, …(1) } to deeply equal { …(2) }
RED:     Tests  1 failed | 496 skipped (497)
```

**M1 share resolve (src/app/scenario-share/[token]/share-resolve.ts)**
```
edit:    strategies.filter((s) => selected[s.id]).flatMap((s) => s.undefined_return_days ?? []) => []
command: npx vitest run src/app/scenario-share/[token]/share-resolve.test.ts --maxWorkers=2
RED:     AssertionError: expected [] to deeply equal [ '2023-01-10', '2023-01-11' ]
RED:     Tests  1 failed | 41 passed (42)
```

**M1 share page (src/app/scenario-share/[token]/page.tsx)**
```
edit:              tinyBaseDays={tinyBaseDays}\n => (removed)
command: npx vitest run src/app/scenario-share/[token]/page.test.tsx --maxWorkers=2
RED:     AssertionError: expected '<main class="mx-auto max-w-4xl px-4 p…' to contain 'left-out:2023-01-06|2023-01-07'
RED:     Tests  1 failed | 29 passed (30)
```

**M1 widget (src/app/(dashboard)/allocations/widgets/attribution/AlphaBetaDecomposition.tsx)**
```
edit:    readTinyBaseDays(data.tinyBaseDays) => []
command: npx vitest run src/app/(dashboard)/allocations/widgets/attribution/AlphaBetaDecomposition.book-btc.test.tsx --maxWorkers=2
RED:     AssertionError: expected { kind: 'ok', …(7) } to match object { kind: 'ok', …(3) }
RED:     Tests  1 failed | 17 passed (18)
```

**M2 rail note (src/app/factsheet/[id]/v2/MetricsColumn.tsx)**
```
edit:    spanNote={benchmarkSpan?.text} => spanNote={undefined}
command: npx vitest run src/app/factsheet/[id]/v2/FactsheetView.headline-coverage.test.tsx --maxWorkers=2
RED:     AssertionError: expected [] to have a length of 1 but got +0
RED:     Tests  1 failed | 206 passed (207)
```

**M2 greeks note (src/app/factsheet/[id]/v2/ExposureAndGreeksPanel.tsx)**
```
edit:    {spanNote ? ( => {false ? (
command: npx vitest run src/app/factsheet/[id]/v2/ExposureAndGreeksPanel.test.tsx --maxWorkers=2
RED:     AssertionError: expected [] to deeply equal [ Array(1) ]
RED:     Tests  1 failed | 45 passed (46)
```

**marks flag not read (src/lib/factsheet/composite-read-path.ts)**
```
edit:    ...(marksCoveredFrom !== null ? { marksCoveredFrom } : {}), => (removed)
command: npx vitest run src/lib/factsheet/build-payload.benchmark-opt.test.ts --maxWorkers=2
RED:     FAIL  |jsdom| src/lib/factsheet/build-payload.benchmark-opt.test.ts > Phase 308: the first pair of a headline span after a break > is left out when a mark may cover the gap
RED:     AssertionError: expected 0.9625000000000004 to be close to 0.75, received difference is 0.21250000000000036, but expected 5e-11
RED:     Tests  1 failed | 16 passed (17)
```

**no anchor before the covered days (src/lib/factsheet/build-payload.ts)**
```
edit:    ? [isoMinusOneDay(covered)] : [] => ? [] as string[] : []
command: npx vitest run src/lib/factsheet/build-payload.benchmark-opt.test.ts --maxWorkers=2
RED:     FAIL  |jsdom| src/lib/factsheet/build-payload.benchmark-opt.test.ts > Phase 308: the first pair of a headline span after a break > spans the days the marks cover, for beta and for the benchmark's own return
RED:     AssertionError: expected 0.8647650375000002 to be close to 0.75, received difference is 0.11476503750000022, but expected 5e-11
RED:     Tests  1 failed | 17 passed (18)
```

**pair kept behind a later guard day (src/lib/factsheet/build-payload.ts)**
```
edit:    a.paired[0] = false; => void a;
command: npx vitest run src/lib/factsheet/build-payload.benchmark-opt.test.ts --maxWorkers=2
RED:     FAIL  |jsdom| src/lib/factsheet/build-payload.benchmark-opt.test.ts > Phase 308: the first pair of a headline span after a break > is left out when a guard day after the marks began hides which days are covered
RED:     AssertionError: expected 0.9625000000000004 to be close to 0.75, received difference is 0.21250000000000036, but expected 5e-11
RED:     Tests  1 failed | 17 passed (18)
```

**last tiny-base day ignored (src/lib/factsheet/build-payload.ts)**
```
edit:    leftOut >= covered ? leftOut : isoMinusOneDay(covered) => isoMinusOneDay(covered)
command: npx vitest run src/lib/factsheet/build-payload.benchmark-opt.test.ts --maxWorkers=2
RED:     FAIL  |jsdom| src/lib/factsheet/build-payload.benchmark-opt.test.ts > Phase 308: the first pair of a headline span after a break > starts after the last tiny-base day, whose mark the first return is measured from
RED:     AssertionError: expected 0.01897845088671768 to be close to -0.01098955461877904, received difference is 0.02996800550549672, but expected 5e-11
RED:     Tests  1 failed | 18 passed (19)
```

**After the last restore**
```
command: npx vitest run src/lib/factsheet/build-payload.benchmark-opt.test.ts src/lib/factsheet/build-payload.test.ts src/lib/factsheet/build-payload.headline-source.test.ts src/lib/factsheet/headline-verdict.parity.test.ts src/lib/factsheet/composite-read-path.headline-basis.test.ts src/lib/factsheet/composite-read-path.test.ts src/app/factsheet/[id]/v2/basis-context.window.test.tsx src/app/factsheet/[id]/v2/FactsheetView.headline-coverage.test.tsx src/app/factsheet/[id]/v2/MetricsColumn.headline-bench.test.tsx --maxWorkers=2
GREEN:   Test Files  9 passed (9)
GREEN:   Tests  564 passed (564)
```
