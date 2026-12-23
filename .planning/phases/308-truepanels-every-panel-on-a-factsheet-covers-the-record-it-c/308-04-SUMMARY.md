---
phase: 308-truepanels
plan: 04
status: complete
requirements-completed: [PROOF-01]
---

# Phase 308 Plan 04: benchmark figures over the headline's days (PR #1597, HELD until 155.2 passes)

Built and reviewed, not merged. Beta examples on MT5 strategies, measured 2026-12-22: 0.115 to 0.397, 0.174 to 0.227, 0.146 to 0.190, 0.154 to 0.201. No published strategy has a break.

## PROOF-01
31 neuters, all RED, run on 2026-12-23 at `1e5ada647`. Each command was GREEN before the edit. The edit was made with a byte copy beside the file, the file was put back from it and compared equal, and the GREEN line is from a run after the last restore. Lines longer than 260 characters are cut.

**P1b rolling corr whole** (`analytics-service/services/metrics.py`)
```
edit:                    else _benchmark_pair(returns, benchmark_returns, tiny_base_days)\n
      =>                 else (aligned_returns, aligned_benchmark)\n
command: cd analytics-service && python -m pytest -q --no-cov -p no:cacheprovider tests/test_headline_benchmark_span.py
RED:     FAILED tests/test_headline_benchmark_span.py::test_scalars_cover_the_headline_span_and_the_charts_keep_the_record
RED:     E       KeyError: 'btc_rolling_correlation_90d'
RED:     1 failed, 3 passed in 5.18s
GREEN:   4 passed in 5.50s
```

**P1c r_squared since** (`analytics-service/services/metrics.py`)
```
edit:    tiny_base_days, _benchmark_since\n    )\n    metrics_json.update
      => tiny_base_days, None\n    )\n    metrics_json.update
command: cd analytics-service && python -m pytest -q --no-cov -p no:cacheprovider tests/test_headline_benchmark_span.py
RED:     FAILED tests/test_headline_benchmark_span.py::test_scalars_cover_the_headline_span_and_the_charts_keep_the_record
RED:     E       assert 0.7547919401837041 == 0.98 ± 1.0e-09
RED:     1 failed, 3 passed in 5.19s
GREEN:   4 passed in 5.50s
```

**P3 tiny unpaired** (`analytics-service/services/metrics.py`)
```
edit:        if tiny_base_days:\n        tiny =
      =>     if False:\n        tiny =
command: cd analytics-service && python -m pytest -q --no-cov -p no:cacheprovider tests/test_headline_benchmark_span.py
RED:     FAILED tests/test_headline_benchmark_span.py::test_a_return_after_a_tiny_base_stretch_is_unpaired
RED:     FAILED tests/test_headline_benchmark_span.py::test_every_benchmark_output_skips_the_tiny_base_interval
RED:     E       AssertionError: assert np.False_
RED:     E       assert 0.08177400876996618 == 1.4 ± 1.0e-09
RED:     2 failed, 2 passed in 5.19s
GREEN:   4 passed in 5.50s
```

**P3 rolling greeks** (`analytics-service/services/metrics.py`)
```
edit:    _benchmark_pair(returns, benchmark, tiny_base_days)\n        aligned_n
      => _benchmark_pair(returns, benchmark)\n        aligned_n
command: cd analytics-service && python -m pytest -q --no-cov -p no:cacheprovider tests/test_headline_benchmark_span.py
RED:     FAILED tests/test_headline_benchmark_span.py::test_every_benchmark_output_skips_the_tiny_base_interval
RED:     E       AssertionError: assert 2 == 1
RED:     1 failed, 3 passed in 5.16s
GREEN:   4 passed in 5.50s
```

**P3 runner wiring** (`analytics-service/services/analytics_runner.py`)
```
edit:    tiny_base_days=_navmtm.tiny_base_days,\n            )
      => tiny_base_days=None,\n            )
command: cd analytics-service && python -m pytest -q --no-cov -p no:cacheprovider tests/test_tiny_base_runner.py
RED:     FAILED tests/test_tiny_base_runner.py::test_the_return_after_a_tiny_day_is_not_paired_with_the_benchmark
RED:     E       assert -0.057970339756973695 == 2.0 ± 1.0e-09
RED:     1 failed, 10 passed in 5.28s
GREEN:   11 passed in 5.18s
```

**P3 composite wiring** (`analytics-service/services/job_worker.py`)
```
edit:                tiny_base_days=_mark_summary.tiny_base_days,\n        )\n    except
      =>             tiny_base_days=None,\n        )\n    except
command: cd analytics-service && python -m pytest -q --no-cov -p no:cacheprovider tests/test_nav_marks_composite.py
RED:     FAILED tests/test_nav_marks_composite.py::test_a_marked_era_tiny_day_is_neither_a_flat_day_nor_unnamed_in_a_composite
RED:     E       AssertionError: assert None == ('2026-03-03', '2026-03-04')
RED:     1 failed, 27 passed in 5.67s
GREEN:   28 passed in 5.48s
```

**T3 align rule** (`src/lib/factsheet/align.ts`)
```
edit:        if (tinyBaseDays.some((d) => d > prev && d < cur)) continue;\n
      => (removed)
command: npx vitest run src/lib/factsheet/align.test.ts --maxWorkers=2
RED:     FAIL  |node| src/lib/factsheet/align.test.ts > tinyBaseDays: the return after a left-out stretch is unpaired (Phase 308) > one listed day inside the interval unpairs it; the series, the one-day flag and the next interval keep
RED:     AssertionError: expected [ true, true, true ] to deeply equal [ true, false, true ]
RED:     Tests  1 failed | 22 passed (23)
GREEN:   Tests  23 passed (23)
```

**T3 cash wiring** (`src/lib/factsheet/build-payload.ts`)
```
edit:        tinyBaseDays: opts?.dataQuality?.tinyBaseDays,\n
      => (removed)
command: npx vitest run 'src/app/factsheet/[id]/v2/basis-context.window.test.tsx' src/lib/factsheet/allocator-portfolio-payload.test.ts --maxWorkers=2
RED:     FAIL  |jsdom| src/lib/factsheet/allocator-portfolio-payload.test.ts > buildAllocatorPortfolioFactsheetPayload - tinyBaseDays (188 D-02, D-06) > the days reach the benchmark pairing of the build (Phase 308)
RED:     FAIL  |jsdom| src/app/factsheet/[id]/v2/basis-context.window.test.tsx > tiny-base days are unpaired in the build and in a selected range (Phase 308) > beta is 2 and the BTC correlation 1 in every bundle and in the range
RED:     AssertionError: expected 28 to be 27 // Object.is equality
RED:     AssertionError: cash: expected 0.788615416564966 to be close to 2, received difference is 1.2113845834350339, but expected 5e-9
RED:     Tests  2 failed | 67 passed (69)
GREEN:   Tests  69 passed (69)
```

**T3 mtm+smoothed wiring** (`src/lib/factsheet/build-payload.ts`)
```
edit:              tinyBaseDays: opts.dataQuality?.tinyBaseDays,\n
      => (removed)
command: npx vitest run 'src/app/factsheet/[id]/v2/basis-context.window.test.tsx' --maxWorkers=2
RED:     FAIL  |jsdom| src/app/factsheet/[id]/v2/basis-context.window.test.tsx > tiny-base days are unpaired in the build and in a selected range (Phase 308) > beta is 2 and the BTC correlation 1 in every bundle and in the range
RED:     AssertionError: mtm: expected 0.788615416564966 to be close to 2, received difference is 1.2113845834350339, but expected 5e-9
RED:     Tests  1 failed | 17 passed (18)
GREEN:   Tests  18 passed (18)
```

**T3 range wiring** (`src/app/factsheet/[id]/v2/basis-context.tsx`)
```
edit:        tinyBaseDays: view.dataQuality?.tinyBaseDays,\n
      => (removed)
command: npx vitest run 'src/app/factsheet/[id]/v2/basis-context.window.test.tsx' --maxWorkers=2
RED:     FAIL  |jsdom| src/app/factsheet/[id]/v2/basis-context.window.test.tsx > tiny-base days are unpaired in the build and in a selected range (Phase 308) > beta is 2 and the BTC correlation 1 in every bundle and in the range
RED:     AssertionError: range: expected 0.5855440878943292 to be close to 2, received difference is 1.4144559121056708, but expected 5e-9
RED:     Tests  1 failed | 17 passed (18)
GREEN:   Tests  18 passed (18)
```

**T3 allocator wiring** (`src/lib/factsheet/allocator-portfolio-payload.ts`)
```
edit:    ...(hasTinyBaseDays ? { dataQuality: { composite: false, tinyBaseDays } } : {}),
      => (removed)
command: npx vitest run src/lib/factsheet/allocator-portfolio-payload.test.ts --maxWorkers=2
RED:     FAIL  |jsdom| src/lib/factsheet/allocator-portfolio-payload.test.ts > buildAllocatorPortfolioFactsheetPayload - tinyBaseDays (188 D-02, D-06) > a valid list lands on dataQuality beside composite false
RED:     FAIL  |jsdom| src/lib/factsheet/allocator-portfolio-payload.test.ts > buildAllocatorPortfolioFactsheetPayload - tinyBaseDays (188 D-02, D-06) > keeps an options caveat already set, and all three of marks, caveat and days at once
RED:     FAIL  |jsdom| src/lib/factsheet/allocator-portfolio-payload.test.ts > buildAllocatorPortfolioFactsheetPayload - tinyBaseDays (188 D-02, D-06) > the days reach the benchmark pairing of the build (Phase 308)
RED:     FAIL  |jsdom| src/lib/factsheet/allocator-portfolio-payload.test.ts > buildAllocatorPortfolioFactsheetPayload - tinyBaseDays (188 D-02, D-06) > with the days alone the payload is the build without them plus dataQuality only
RED:     AssertionError: expected undefined to deeply equal { composite: false, …(1) }
RED:     AssertionError: expected { composite: false, …(1) } to deeply equal { composite: false, …(2) }
RED:     Tests  4 failed | 47 passed (51)
GREEN:   Tests  51 passed (51)
```

**T4 span noun** (`src/lib/factsheet/joint.ts`)
```
edit:    block.summarySince !== undefined ? "span" : "record"
      => "record"
command: npx vitest run 'src/app/factsheet/[id]/v2/benchmark-joint-state.test.ts' --maxWorkers=2
RED:     FAIL  |jsdom| src/app/factsheet/[id]/v2/benchmark-joint-state.test.ts > benchmarkJointState > a Dated row's block names the measured span, not the record (Phase 308)
RED:     AssertionError: expected 'Alpha, beta, information ratio and ca…' to be 'Alpha, beta, information ratio and ca…' // Object.is equality
RED:     Tests  1 failed | 18 passed (19)
GREEN:   Tests  19 passed (19)
```

**T4 strip copy** (`src/app/factsheet/[id]/v2/MetricsColumn.tsx`)
```
edit:    Every figure in this strip covers only that span;
      => Every figure in this strip except α and IR covers only that span;
command: npx vitest run 'src/app/factsheet/[id]/v2/FactsheetView.headline-coverage.test.tsx' --maxWorkers=2
RED:     FAIL  |jsdom| src/app/factsheet/[id]/v2/FactsheetView.headline-coverage.test.tsx > the Dated note beside the headline, the KPI strip (D-01, UI-SPEC 1.3 S1) > a single-key row: the span, the reasons and what the strip covers, muted, no glyph
RED:     FAIL  |jsdom| src/app/factsheet/[id]/v2/FactsheetView.headline-coverage.test.tsx > the Dated note beside the headline, the KPI strip (D-01, UI-SPEC 1.3 S1) > a COMPOSITE row says the same, word for word (RED at HEAD: composites showed no note)
RED:     FAIL  |jsdom| src/app/factsheet/[id]/v2/FactsheetView.headline-coverage.test.tsx > the Dated note beside the headline, the KPI strip (D-01, UI-SPEC 1.3 S1) > with the alpha and IR cells shown, the strip says every figure covers the span, those two included (Ph
RED:     FAIL  |jsdom| src/app/factsheet/[id]/v2/FactsheetView.headline-coverage.test.tsx > the Dated note beside the headline, the KPI strip (D-01, UI-SPEC 1.3 S1) > zero guard reasons: the break is named as a break in the return chain
RED:     AssertionError: expected [] to have a length of 1 but got +0
RED:     AssertionError: expected 'Measured since Apr 18, 2026; earlier …' to be 'Measured since Apr 18, 2026; earlier …' // Object.is equality
RED:     Tests  8 failed | 199 passed (207)
GREEN:   Tests  207 passed (207)
```

**T5 cache key** (`src/app/factsheet/[id]/v2/page.tsx`)
```
edit:    ["factsheet-v2-payload-v38"
      => ["factsheet-v2-payload-v35"
command: npx vitest run 'src/app/factsheet/[id]/v2/page.public-cache-key.test.tsx' --maxWorkers=2
RED:     FAIL  |jsdom| src/app/factsheet/[id]/v2/page.public-cache-key.test.tsx > WR-02 — the public factsheet cache is keyed by the analytics run it was built from > KEY SHAPE: the key is the shape version, the id, computed_at, the two trade-fact members and computati
RED:     FAIL  |jsdom| src/app/factsheet/[id]/v2/page.public-cache-key.test.tsx > 167.1.2.2.2 plan 10 - a tick or a provenance write that leaves computed_at alone still refreshes the page > the key carries the raw stamp and a short fingerprint, never the provenance JSO
RED:     FAIL  |jsdom| src/app/factsheet/[id]/v2/page.public-cache-key.test.tsx > 166.3.1 D-05 - the key's last member is the row's computation_status > KEY SHAPE edge: a row whose analytics embed carries no status keys on the sentinel "none", never on undefined
RED:     FAIL  |jsdom| src/app/factsheet/[id]/v2/page.public-cache-key.test.tsx > 237 CACHE-03 - a failed BTC price read is rendered, never stored > GOOD-AFTER-BAD: request 1's failed read has no USD view; request 2 under the same key rebuilds and carries one
RED:     AssertionError: expected [ Array(1) ] to deeply equal [ Array(1) ]
RED:     AssertionError: expected [ 'factsheet-v2-payload-v35', …(4) ] to deeply equal [ 'factsheet-v2-payload-v38', …(4) ]
RED:     Tests  4 failed | 21 passed (25)
GREEN:   Tests  25 passed (25)
```

**M1 pairing** (`src/app/(dashboard)/allocations/lib/scenario-benchmark.ts`)
```
edit:        COMPARATOR_CALENDARS.btc,\n    tinyBaseDays,\n
      =>     COMPARATOR_CALENDARS.btc,\n
command: npx vitest run 'src/app/(dashboard)/allocations/lib/scenario-benchmark.pairing.test.ts' --maxWorkers=2
RED:     FAIL  |jsdom| src/app/(dashboard)/allocations/lib/scenario-benchmark.pairing.test.ts > pairScenarioWithBtc (SC12, D-68): the engine's three pairing rules > an interval over a day the legs name as left out is unpaired; an unnamed gap stays paired (Phase 308)
RED:     AssertionError: expected [ '2025-03-04', '2025-03-06', …(1) ] to deeply equal [ '2025-03-04', '2025-03-07' ]
RED:     Tests  1 failed | 13 passed (14)
GREEN:   Tests  14 passed (14)
```

**M1 stress** (`src/app/(dashboard)/allocations/lib/scenario-stress.ts`)
```
edit:    btcCloses, undefined, opts?.tinyBaseDays)
      => btcCloses)
command: npx vitest run 'src/app/(dashboard)/allocations/lib/scenario-stress.test.ts' --maxWorkers=2
RED:     FAIL  |jsdom| src/app/(dashboard)/allocations/lib/scenario-stress.test.ts > computeScenarioStress — β-propagated shock (STRESS-01) > the legs' left-out days reach the beta's pairing (Phase 308)
RED:     AssertionError: expected 0.6166314971551763 to be close to 2, received difference is 1.3833685028448237, but expected 5e-9
RED:     Tests  1 failed | 20 passed (21)
GREEN:   Tests  21 passed (21)
```

**M1 bench section** (`src/app/(dashboard)/allocations/components/ScenarioBenchmarkSection.tsx`)
```
edit:    computeScenarioBenchmark(portfolioDaily, btc, periodsPerYear, tinyBaseDays)
      => computeScenarioBenchmark(portfolioDaily, btc, periodsPerYear)
command: npx vitest run 'src/app/(dashboard)/allocations/components/ScenarioBenchmarkSection.test.tsx' --maxWorkers=2
RED:     FAIL  |jsdom| src/app/(dashboard)/allocations/components/ScenarioBenchmarkSection.test.tsx > ScenarioBenchmarkSection D-15 gate on annualized active metrics > the legs' left-out days reach the heading's count and the beta (Phase 308)
RED:     AssertionError: expected '0.72' to be '2.00' // Object.is equality
RED:     Tests  1 failed | 18 passed (19)
GREEN:   Tests  19 passed (19)
```

**M1 stress section** (`src/app/(dashboard)/allocations/components/StressVarSection.tsx`)
```
edit:    shock: Number(shockId), tinyBaseDays }
      => shock: Number(shockId) }
command: npx vitest run 'src/app/(dashboard)/allocations/components/StressVarSection.test.tsx' --maxWorkers=2
RED:     FAIL  |jsdom| src/app/(dashboard)/allocations/components/StressVarSection.test.tsx > StressVarSection > the legs' left-out days reach the beta-shock (Phase 308): a 2x book under -30% reads -60%
RED:     AssertionError: expected '-22.92%' to match /60\.00%/
RED:     Tests  1 failed | 13 passed (14)
GREEN:   Tests  14 passed (14)
```

**M1 composer** (`src/app/(dashboard)/allocations/components/ScenarioComposer.tsx`)
```
edit:              tinyBaseDays={blendTinyBaseDays}\n
      => (removed)
command: npx vitest run 'src/app/(dashboard)/allocations/components/ScenarioComposer.test.tsx' -t 'reach the engine as the leg' --maxWorkers=2
RED:     FAIL  |jsdom| src/app/(dashboard)/allocations/components/ScenarioComposer.test.tsx > ScenarioComposer — Phase 10 Plan 06b > 188 D-07 round 1 (MEDIUM-4) a book strategy's tiny_base_days reach the engine as the leg's undefined_return_days
RED:     AssertionError: expected { benchmark: undefined, …(1) } to deeply equal { …(2) }
RED:     Tests  1 failed | 496 skipped (497)
GREEN:   Tests  1 passed | 496 skipped (497)
```

**M1 share resolve** (`src/app/scenario-share/[token]/share-resolve.ts`)
```
edit:    strategies.filter((s) => selected[s.id]).flatMap((s) => s.undefined_return_days ?? [])
      => []
command: npx vitest run 'src/app/scenario-share/[token]/share-resolve.test.ts' --maxWorkers=2
RED:     FAIL  |jsdom| src/app/scenario-share/[token]/share-resolve.test.ts > resolveSharedScenario - a leg names the tiny-base days its series lacks (188 D-07) > hands the page the selected legs' left-out days for the BTC pairing (Phase 308)
RED:     AssertionError: expected [] to deeply equal [ '2023-01-10', '2023-01-11' ]
RED:     Tests  1 failed | 41 passed (42)
GREEN:   Tests  42 passed (42)
```

**M1 share page** (`src/app/scenario-share/[token]/page.tsx`)
```
edit:              tinyBaseDays={tinyBaseDays}\n
      => (removed)
command: npx vitest run 'src/app/scenario-share/[token]/page.test.tsx' --maxWorkers=2
RED:     FAIL  |jsdom| src/app/scenario-share/[token]/page.test.tsx > ScenarioSharePage — BTC leg shares blend in USD (164.6.6.2 D-22) > reads data_quality_flags.tiny_base_days into the resolver, and a malformed list changes nothing
RED:     AssertionError: expected '<main class="mx-auto max-w-4xl px-4 p…' to contain 'left-out:2023-01-06|2023-01-07'
RED:     Tests  1 failed | 29 passed (30)
GREEN:   Tests  30 passed (30)
```

**M1 widget** (`src/app/(dashboard)/allocations/widgets/attribution/AlphaBetaDecomposition.tsx`)
```
edit:    readTinyBaseDays(data.tinyBaseDays)
      => []
command: npx vitest run 'src/app/(dashboard)/allocations/widgets/attribution/AlphaBetaDecomposition.book-btc.test.tsx' --maxWorkers=2
RED:     FAIL  |jsdom| src/app/(dashboard)/allocations/widgets/attribution/AlphaBetaDecomposition.book-btc.test.tsx > AlphaBetaDecomposition — the book against BTC (169.4-02, D-69) > parity holds on a book with left-out tiny-base days, and they change the figure (Phase
RED:     AssertionError: expected { kind: 'ok', …(7) } to match object { kind: 'ok', …(3) }
RED:     Tests  1 failed | 17 passed (18)
GREEN:   Tests  18 passed (18)
```

**M2 rail note** (`src/app/factsheet/[id]/v2/MetricsColumn.tsx`)
```
edit:    spanNote={benchmarkSpan?.text}
      => spanNote={undefined}
command: npx vitest run 'src/app/factsheet/[id]/v2/FactsheetView.headline-coverage.test.tsx' --maxWorkers=2
RED:     FAIL  |jsdom| src/app/factsheet/[id]/v2/FactsheetView.headline-coverage.test.tsx > the {B} clause ships with the benchmark-span change (UI-SPEC 1.5) > S6: the Benchmark section names its span on a Dated row with a comparator, and nowhere else (Phase 308)
RED:     AssertionError: expected [] to have a length of 1 but got +0
RED:     Tests  1 failed | 206 passed (207)
GREEN:   Tests  207 passed (207)
```

**M2 greeks note** (`src/app/factsheet/[id]/v2/ExposureAndGreeksPanel.tsx`)
```
edit:    {spanNote ? (
      => {false ? (
command: npx vitest run 'src/app/factsheet/[id]/v2/ExposureAndGreeksPanel.test.tsx' --maxWorkers=2
RED:     FAIL  |jsdom| src/app/factsheet/[id]/v2/ExposureAndGreeksPanel.test.tsx > Benchmark greeks: the other states > a Dated row names the span its figures cover; a clean row does not (Phase 308)
RED:     AssertionError: expected [] to deeply equal [ Array(1) ]
RED:     Tests  1 failed | 45 passed (46)
GREEN:   Tests  46 passed (46)
```

**P1 scalars cover the span** (`analytics-service/services/metrics.py`)
```
edit:    _tz_naive_like_qs(headline).index[0] if _chain_broken else None
      => None
command: cd analytics-service && python -m pytest -q --no-cov -p no:cacheprovider tests/test_headline_benchmark_span.py tests/test_benchalign.py
RED:     FAILED tests/test_headline_benchmark_span.py::test_scalars_cover_the_headline_span_and_the_charts_keep_the_record
RED:     FAILED tests/test_headline_benchmark_span.py::test_the_first_day_of_the_span_keeps_its_real_interval
RED:     FAILED tests/test_benchalign.py::test_benchalign_derive_basis_broker_nan_benchmark_family_is_the_inner_join
RED:     FAILED tests/test_benchalign.py::test_benchalign_derive_basis_zero_fill_benchmark_family_is_the_inner_join
RED:     E       assert -0.8880551962052611 == 1.4 ± 1.0e-09
RED:     E       assert 2.02205882352941 == 2.0 ± 1.0e-09
RED:     5 failed, 28 passed, 28 warnings in 5.81s
GREEN:   33 passed, 28 warnings in 6.27s
```

**marks flag not read** (`src/lib/factsheet/composite-read-path.ts`)
```
edit:        ...(marksCoveredFrom !== null ? { marksCoveredFrom } : {}),\n
      => (removed)
command: npx vitest run src/lib/factsheet/build-payload.benchmark-opt.test.ts --maxWorkers=2
RED:     FAIL  |jsdom| src/lib/factsheet/build-payload.benchmark-opt.test.ts > Phase 308: the first pair of a headline span after a break > spans the days the marks cover, for beta and for the benchmark's own return
RED:     FAIL  |jsdom| src/lib/factsheet/build-payload.benchmark-opt.test.ts > Phase 308: the first pair of a headline span after a break > is left out when a guard day after the marks began hides which days are covered
RED:     AssertionError: expected 0.8647650375000002 to be close to 0.75, received difference is 0.11476503750000022, but expected 5e-11
RED:     AssertionError: expected 0.9625000000000004 to be close to 0.75, received difference is 0.21250000000000036, but expected 5e-11
RED:     Tests  2 failed | 17 passed (19)
GREEN:   Tests  19 passed (19)
```

**no anchor before the covered days** (`src/lib/factsheet/build-payload.ts`)
```
edit:    before < covered && covered < first\n      ?
      => false\n      ?
command: npx vitest run src/lib/factsheet/build-payload.benchmark-opt.test.ts --maxWorkers=2
RED:     FAIL  |jsdom| src/lib/factsheet/build-payload.benchmark-opt.test.ts > Phase 308: the first pair of a headline span after a break > spans the days the marks cover, for beta and for the benchmark's own return
RED:     AssertionError: expected 0.8647650375000002 to be close to 0.75, received difference is 0.11476503750000022, but expected 5e-11
RED:     Tests  1 failed | 18 passed (19)
GREEN:   Tests  19 passed (19)
```

**pair kept behind a later guard day** (`src/lib/factsheet/build-payload.ts`)
```
edit:     a.paired[0] = false;
      =>  void a;
command: npx vitest run src/lib/factsheet/build-payload.benchmark-opt.test.ts --maxWorkers=2
RED:     FAIL  |jsdom| src/lib/factsheet/build-payload.benchmark-opt.test.ts > Phase 308: the first pair of a headline span after a break > is left out when a guard day after the marks began hides which days are covered
RED:     AssertionError: expected 0.9625000000000004 to be close to 0.75, received difference is 0.21250000000000036, but expected 5e-11
RED:     Tests  1 failed | 18 passed (19)
GREEN:   Tests  19 passed (19)
```

**last tiny-base day ignored** (`src/lib/factsheet/build-payload.ts`)
```
edit:    leftOut >= covered ? leftOut : 
      => (removed)
command: npx vitest run src/lib/factsheet/build-payload.benchmark-opt.test.ts --maxWorkers=2
RED:     FAIL  |jsdom| src/lib/factsheet/build-payload.benchmark-opt.test.ts > Phase 308: the first pair of a headline span after a break > starts after the last tiny-base day, whose mark the first return is measured from
RED:     AssertionError: expected 0.01897845088671768 to be close to -0.01098955461877904, received difference is 0.02996800550549672, but expected 5e-11
RED:     Tests  1 failed | 18 passed (19)
GREEN:   Tests  19 passed (19)
```

**T2 joint figures cover the span** (`src/lib/factsheet/comparator-block.ts`)
```
edit:        span ?? { joint,
      =>     { joint,
command: npx vitest run src/lib/factsheet/comparator-block.headline-span.test.ts --maxWorkers=2
RED:     FAIL  |jsdom| src/lib/factsheet/comparator-block.headline-span.test.ts > the joint figures cover the span from {D} (Phase 308) > every joint figure and the overlap verdict read the paired days dated on or after the start
RED:     FAIL  |jsdom| src/lib/factsheet/comparator-block.headline-span.test.ts > the joint figures cover the span from {D} (Phase 308) > the ten-day floor counts the span's paired days, not the record's
RED:     FAIL  |jsdom| src/lib/factsheet/comparator-block.headline-span.test.ts > the joint figures cover the span from {D} (Phase 308) > a strategy that moves only before the span has a flat leg
RED:     AssertionError: expected -0.6869565217391301 to be close to 1.4, received difference is 2.08695652173913, but expected 5e-11
RED:     AssertionError: expected { alpha: 0.47608695652173927, …(8) } to be null
RED:     Tests  3 failed | 9 passed (12)
GREEN:   Tests  12 passed (12)
```

**H1 the span is aligned on its own dates** (`src/lib/factsheet/build-payload.ts`)
```
edit:    alignComparators([...anchor, ...dates.filter((d) => d >= from)], args.benchmarkPrices, args.tinyBaseDays)
      => (Object.fromEntries(Object.entries(al).map(([k, x]) => [k, x && { ...x, returns: [...anchor.map(() => null), ...x.returns.slice(spanStart)], paired: [...anchor.map(() => false), ...x.paired.slice(spanStart)], oneDay: [...anchor.map(() => false), ...x.oneDay.slice(spanStart)] }])) as typeof al)
command: npx vitest run 'src/app/factsheet/[id]/v2/basis-context.window.test.tsx' --maxWorkers=2
RED:     FAIL  |jsdom| src/app/factsheet/[id]/v2/basis-context.window.test.tsx > a Dated row's first headline day pairs with its own benchmark move (Phase 308) > beta is the span's 1.4 and the benchmark column leaves the fall out
RED:     FAIL  |jsdom| src/app/factsheet/[id]/v2/basis-context.window.test.tsx > a Dated row's first headline day pairs with its own benchmark move (Phase 308) > the range from the first headline day to the end shows the same joint and benchmark column
RED:     AssertionError: expected 0.05640373569518147 to be close to 1.4, received difference is 1.3435962643048185, but expected 5e-9
RED:     AssertionError: btc: expected { alpha: NaN, …(8) } to deeply equal { alpha: NaN, …(8) }
RED:     Tests  2 failed | 16 passed (18)
GREEN:   Tests  18 passed (18)
```
