# Phase 282 deferred items

## From 282-07 (2026-12-14)

- `src/lib/factsheet/compute.conventions.test.ts` fixtures B ("a series with zero-return days") and C ("a series with interior calendar gaps") fail on the local host (arm64, node v25.8.1): the FROZEN inline snapshot differs in the last digit of a float (`"skew": -0.11360716852722537` expected, `-0.11360716852722538` received). Phase 282 changes nothing under `src/lib/factsheet`. Not fixed here (out of scope). CI runs on ubuntu x64, where it is presumably green; re-measure there before treating it as a defect.
- The full local `npm run test:coverage` run times out (5000 ms) in several load-sensitive files (`scripts/factsheet-census/count.test.tsx`, `self-referential-oracle`, `return-stats.single-source`, `spec-disabling.invariant`, `ci-apt-bounded` R4, and on some runs `check-planning-hygiene`, `seam-venue-vocabulary.invariant`, `accounttruth-census`, `mutation-runner-floors`). Each passes alone. Names are in 282-07-SUMMARY.md.
  status: acknowledged
