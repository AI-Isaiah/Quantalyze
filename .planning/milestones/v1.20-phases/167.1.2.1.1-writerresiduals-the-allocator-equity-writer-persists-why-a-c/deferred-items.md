# Deferred items, phase 167.1.2.1.1

## Plan 01

- `src/lib/factsheet/compute.conventions.test.ts` (2 inline snapshots, "fixture B: a series with zero-return days" and "fixture C: a series with interior calendar gaps") fails. It fails the same way on the main checkout at `d1852bc26`, before any change from this phase, and plan 01 touches nothing under `src/lib/factsheet`. Out of scope; not fixed.
  status: acknowledged
