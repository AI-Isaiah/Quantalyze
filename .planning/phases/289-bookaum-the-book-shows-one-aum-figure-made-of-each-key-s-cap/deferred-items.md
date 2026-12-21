# Phase 289 deferred items

## From plan 289-07 (found, not fixed: outside its scope)

- `src/__tests__/recompute-verdict-census.test.ts` ("retired surfaces are gone ...") fails at the 289-07 base `40bf0bb41`:
  `retired: StrategyBreakdownTable is named by src/app/(dashboard)/allocations/AllocationDashboardV2.tsx, src/app/(dashboard)/allocations/components/StrategyBreakdownTable.tsx`.
  Phase 237 retired a different component of that name and listed it in the census' `RETIRED` array; plan 289-06 reused the name.
  Options: rename the 289 component (and its test, mount and census entries), or take the name off `RETIRED` with a dated reason.
  Introduced by 289-06 (`29b96d895`, `f5e281924`). Not run by 289-06's own verification.
- Seeded verify and N7-B PROOF-01 for plan 289-07 (see 289-07-SUMMARY.md, "Seeded verify PENDING").

## Resolved 2026-12-21 (orchestrator): S2 component renamed to `AumByStrategyTable`

`recompute-verdict-census.test.ts` lists `StrategyBreakdownTable` as a retired surface (Phase 237), and plan 289-06 reused the name for S2. The retired list is the older pinned invariant, so the 289 component was renamed instead of taking the name off the list (Rule 7). Source, tests, and the forward-facing docs (plans 08 and 13, UI-SPEC, VALIDATION, PATTERNS) now say `AumByStrategyTable`. The SUMMARYs of plans 06 and 07 keep the old name as the historical record.

## Resolved 2026-12-21 (orchestrator): Bybit exchange badge contrast

Plan 07's seeded axe run was the first to put a Bybit key in front of axe. `/profile?tab=exchanges` failed `color-contrast` (serious) on the `BYB` badge: `#C2410C` on `#FFE4D6` measures 4.27:1, under the 4.5:1 minimum. The badge has used that colour since 2026-04-09, and every allocator with a Bybit key sees it. The fix moves the foreground to orange-800 `#9A3412`, which measures 6.03:1 on the same background. That is the same hue family and the same 800-shade pairing the Binance badge uses (`#92400E`). DESIGN.md does not define the badge colours, so no DESIGN.md token moves. The seeded axe cases are the gate. Their re-run comes with the UI PR's `e2e-seeded` job, or with the next local lane run.

## From plan 289-13 (found, not fixed: outside its scope)

- `src/lib/upstash-ratelimit.pin.test.ts` fails 4 arms (`[upstash host] sends EVALSHA, then EVAL ...`, `[vercel-storage host] ...`, `[localhost] ...`, `[reset] resetUsedTokens ...`) at the 289-13 checkout, alone and in the full `src/lib` run. The installed `node_modules/@upstash/ratelimit` is v2.0.8 while `package.json` pins `^2.2.4`, so the wire form differs. Environmental (a stale install in the worktree), not caused by any 289 file; CI installs from the lockfile.
