# Deferred items (Phase 262)

- `src/lib/factsheet/compute.conventions.test.ts`, "compute() with no conventions argument is byte-identical to the pre-change compute() (D-36, W1, FROZEN)", fixtures B and C: two inline snapshots differ in the last float digit (`skew` -0.11360716852722537 expected, -0.11360716852722538 received). Found while running plan 04's factsheet suite. The test imports only `./compute` and `./basis-metrics`, so it is independent of plan 04's changes. Not fixed (out of scope).
  status: acknowledged
