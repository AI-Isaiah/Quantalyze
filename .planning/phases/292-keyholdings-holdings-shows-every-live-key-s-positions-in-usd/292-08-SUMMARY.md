---
phase: 292-keyholdings-holdings-shows-every-live-key-s-positions-in-usd
plan: 08
subsystem: e2e
tags: [EXPO-01, EXPO-04, reflow, axe, seed, holdings, exposure-by-key]
requires: ["292-07", "292-11"]
provides:
  - seedAllocatorKeyBook({ allocatorUserId }) in e2e/helpers/seed-test-project.ts (two live keys on different venues plus one revoked key with an older row)
  - six seeded reflow cases (one-strategy and several-strategy book, three viewports) anchored on the visible `Exposure by key` eyebrow
  - nine seeded axe cases (three per viewport) on /allocations?tab=holdings under the strict all-impact gate
affects: [292-09, 292-10]
tech-stack:
  added: []
  patterns: ["a seed that builds on seedAllocatorBook and adds rows only through the guarded getAdmin() client", "every case pins the table's own row count before it measures, so a page that never drew the table cannot pass vacuously"]
key-files:
  created: []
  modified:
    - e2e/helpers/seed-test-project.ts
    - e2e/reflow-sweep-authed.spec.ts
    - e2e/axe-app-wide.spec.ts
key-decisions:
  - "The new reflow cases are their own describe with their own seeded allocators, so an owned book cannot change what the sweep's honest-empty Holdings row sees"
  - "The reflow cases run at the sweep's shipped viewports (V390, V640, V960), not 288's 320px: the later founder decision (2026-09-27) governs"
requirements-completed: []
status: complete
commits: 2
plan_head_before: 591d890d73092302e01adc7d00d958a8888e9df8
plan_head_after: bfde9ca4fdf20ab9375a08488957e4f78807d6e9
actuals:
  tokens: 3500
  tasks: 2
  commits: 2
---

# Phase 292 Plan 08: Holdings reflow and axe over a real several-key book Summary

The Holdings tab's new `Exposure by key` table is now measured for reflow and axe over a real seeded book, one-strategy and several-strategy, with a revoked key's departed row shown and hidden. **None of the new cases has been run**: the local stack was not booted (see "PROOF-01 records"), so the two backstop truths stay `human_needed` until CI's `e2e-seeded` job reports them.

PR membership: PR-C, HELD under CONTEXT's 155.2 test (292-04); test-only files, no figure moves. `commits: 2` is measured before this SUMMARY's own commit (`git rev-list --count 591d890d7..HEAD`). `actuals.tokens` is chars/4 over the realized diff (13,897 chars).

## Commits

| Task | Commit | What |
|---|---|---|
| 1 (tracer) | `648fddbbb` | `seedAllocatorKeyBook`; the six reflow cases |
| 2 | `bfde9ca4f` | the nine axe cases |

## What changed

- `seedAllocatorKeyBook({ allocatorUserId, days? })` calls `seedAllocatorBook` for the first live key (its binance key, BTC spot row, derived equity curve and the EmptyState gate are reused), then through the same `getAdmin()` client adds: a live OKX key with its own `venue_account_id`, one spot row (ETH) and one derivative row (short, dated today); and a bybit key written with `sync_status: "revoked"` through the writer's `extras` UPDATE, with one spot row dated 30 days earlier. A revoked key fails `isLiveKey`, so that row is the page's departed row. It returns `{ apiKeyId, secondKeyId, revokedKeyId }`. `seedAllocatorBook` is not edited, so its other callers are byte-identical.
- `reflow-sweep-authed.spec.ts`: a new describe (own `HAS_SEED_ENV` skip, two seeded allocators in `beforeAll`) with `HOLDINGS_BOOKS` x the sweep's `VIEWPORTS`. Each case logs in, loads `/allocations?tab=holdings`, expects `key-exposure-row` to count 1 (one-strategy) or 2 (several: the revoked key's row is not a table row), then `assertNoReflow(page, 'h4:has-text("Exposure by key")')`. The shipped honest-empty `allocations Holdings` rows are untouched.
- `axe-app-wide.spec.ts`: three cases per viewport inside the authed standalone matrix, same strict `violations` equality and the same describe-level `HAS_SEED_ENV` skip: (1) one-strategy book; (2) several-strategy book, toggle on (asserts the checkbox is checked, anchors on `tr[data-departed="true"]` containing `Key revoked`); (3) the same book after unchecking `Show holdings from keys needing attention`, anchored on the shipped `hidden from keys needing attention` line, with zero departed rows left.

## Verification

- Step 0: `node scripts/verify-plan-anchors.mjs <plan>`: `claims: 8 checked`, `OK: 1 plan file(s), no stale claims.`, exit 0. `npm ci` was not run (the worktree's `node_modules` is a symlink to the phase checkout's install; the task prompt forbids install commands; no package added, T-292-SC).
- `--list` at HEAD (before any edit): `Total: 106 tests in 2 files`.
- `--list` after Task 1 (reflow spec alone): `Total: 67 tests in 1 file`; six new titles contain `Exposure by key`.
- `--list` after Task 2: `Total: 121 tests in 2 files` (106 + 6 reflow + 9 axe). Nine new titles contain `tab=holdings`.
- Self-skip, no seed env: `env -u TEST_SUPABASE_URL -u TEST_SUPABASE_SERVICE_ROLE_KEY CI=1 npx playwright test e2e/reflow-sweep-authed.spec.ts e2e/axe-app-wide.spec.ts -g "tab=holdings|Exposure by key"`: `Running 15 tests using 1 worker`, `15 skipped`.
- `npx tsc --noEmit`: exit 0, no output (after Task 1 and after Task 2). `npx eslint --no-cache` over the three files: exit 0.
- Acceptance greps (`grep -a -c`): `seedAllocatorKeyBook` in seed-test-project.ts 3 (HEAD 0, expect >= 1); `Exposure by key` in reflow-sweep-authed.spec.ts 6 (HEAD 0, expect >= 1); `tab=holdings` in axe-app-wide.spec.ts 4 (HEAD 0, expect >= 3).
- `npm run lint` (eslint over `src/` plus the five check scripts): exit 0, last line `[check-demo-credential-digests] OK`.
- AGENTS.md: no Next API is touched (e2e files only); `node_modules/next/dist/docs/` was not needed.

## PROOF-01 records

**N8-A: UNRUN.** The orchestrator's note for this plan forbids booting the local Supabase/Docker stack (the machine is heavily loaded and the founder needs the laptop), and the seeded specs need it (`scripts/local-stack/run.sh up`). The planned neuter (a byte backup of `src/app/(dashboard)/allocations/ExposureSection.tsx`, `grid-cols-1` replaced with `grid`, then the several-strategy reflow case RED, `cp` restore, `cmp`, GREEN) was therefore not performed. No backup was made and no product file was touched. The new reflow cases have never failed on a deliberately broken layout, so their ability to fail is unproven.

**N8-B: UNRUN.** Same reason. The planned neuter (a byte backup of `KeyExposureTable.tsx`, the Total row's `<th scope="row">` rendered with no text, to be RED naming axe rule `empty-table-header`) was not performed. The stop-and-report condition in the plan (a RED naming another rule, or no RED, meaning the case does not reach the new table) therefore has not been tested either.

Docker: no container was started by this plan; none to clean up.

## Truths still open (human_needed)

- `S6 Combined exposure and Exposure by key, overflow: no horizontal page overflow on /allocations?tab=holdings for the one-strategy and several-strategy books, measured by the seeded reflow sweep`: **human_needed** until the CI `e2e-seeded` job on the PR head reports the six reflow cases green (both specs are in its `playwright test` list in `.github/workflows/ci.yml`).
- `axe reports zero violations on the Holdings tab for both books, with the toggle on and off and a departed row shown`: **human_needed** until the same job reports the nine axe cases green.
- `PROOF-01 (V-2)`: UNRUN, recorded above. Not claimed green.

Things in the new cases that I could not exercise and CI will:
- The revoked key is written with only `sync_status: "revoked"` (`is_active` left at its default). `isLiveKey` is false on that alone, so the row should be departed, but the DB writer and any trigger on `api_keys` were not run.
- The several-strategy reflow and axe cases assert exactly 2 `key-exposure-row`s, from reading `keyExposureRows` (live keys only; a revoked key is skipped). If an extra row appears, the count assertion names it.
- The second key's derivative row uses `BTC-USDT-SWAP` and `side: "short"`; the plan did not fix the symbol.

## Deviations from Plan

### Auto-fixed Issues

None. The plan executed as written, with two notes:

- The plan's flagged assumption (288 says 320px) is followed as written: the cases use the sweep's shipped viewports V390, V640, V960 (founder decision 2026-09-27). The difference from 288's 320px is reported here and in the new describe's header comment.
- The plan names the toggle "on (the default)" for the axe case: confirmed by `useState(true)` for `showRevoked` in `HoldingsTabPanel.tsx`, and the case also asserts the checkbox is checked.

## Authentication gates

None.

## Known Stubs

None. No hardcoded empty values reach a UI; the seed values are synthetic, with `uniqueSuffix` ids and the shipped placeholder ciphertext.

## Threat Flags

None. The only new write path is `seedAllocatorKeyBook`, which writes through `getAdmin()` (T-292-23: `assertNotProductionSupabaseUrl` and the service-role check run before any write) and uses synthetic labels (T-292-24).

## Self-Check: PASSED

Found: the three modified e2e files, commits `648fddbbb` and `bfde9ca4f` (both ancestors of HEAD). No STATE.md or ROADMAP.md edits.

## Addendum 2026-12-21: the e2e cases and the PROOF-01 neuters, run on the local-stack lane

The original N8-A and N8-B lines above stay as lineage. On 2026-12-21 the cases were run on a local-stack lane, private to the machine: `scripts/local-stack/run.sh up`, and `--assert-local-handoff` printed `handoff is loopback`. The run then seeded, built and started the app. The command was `CI=1 npx playwright test e2e/reflow-sweep-authed.spec.ts e2e/axe-app-wide.spec.ts -g "tab=holdings|Exposure by key" --retries 0 --timeout 60000 --reporter=list`. CI's `e2e-seeded` job on PR-C (#1562, head `bf32d239b`) agreed with the first run: `9 failed`, `329 passed`.

- **Clean-tree baseline (PR-C head `bf32d239b`): `9 failed`, `6 passed`.** All 6 reflow cases passed. All 9 axe cases failed on two violations:
  - `empty-table-header`: the Notes `<th aria-label="Notes" />` in `HoldingsTable.tsx`. It predates this phase, and these are the first axe cases that load a populated Holdings table.
  - `heading-order`: the Exposure section's `h3` came directly after the page `h1`, because 292-07 made it the tab's first child.
- **The two fixes:**
  - `70c623d17` puts sr-only `Notes` text in that header.
  - `9b3fbefa4` changes the Holdings tab's section headings from h3 to h2 and its exposure cards from h4 to h3. Classes are unchanged, matching the Overview tab's convention.
  - The UI-SPEC lines that say "h3 on Holdings, h4 for `Exposure by key`" (292-UI-SPEC lines 196 and 300, 288-UI-SPEC line 158) are now out of date. Sections are h2 and cards are h3.
  - After the fixes: `15 passed`.
- **N8-A as planned did NOT bite.** The edit was `ExposureSection.tsx` `grid grid-cols-1 gap-4` → `grid grid gap-4`, then a rebuild. Result: `15 passed`, all 6 reflow cases still green. Restored with `cp`, `CMP_OK_N8A`. Why: `KeyExposureTable`'s own wrapper has `grid-cols-1` (`minmax(0,1fr)`), and that clamps the table by itself.
- **N8-A′, the reflow gate's biting neuter.** The edit was `KeyExposureTable.tsx` outer wrapper `grid grid-cols-1 gap-2` → `grid gap-2`. This phase added that class. RED: `2 failed`, `13 passed`:
  - `✘ V390 allocations Holdings, Exposure by key, one-strategy book — no horizontal overflow`, `Error: reflow: main=224 doc=0 scroller=main offender=H3.font-metric.text-micro`
  - `✘ V390 … several-strategy book (two live keys, one revoked key) — no horizontal overflow`, `Error: reflow: main=245 doc=0 scroller=main offender=H3.font-metric.text-micro`
  - V640 and V960 stayed clean. Restored with `cp`, `CMP_OK`. GREEN after a rebuild: `15 passed`.
- **N8-B bit as planned.** The edit removed the text `Total` from the `KeyExposureTable` Total row `<th scope="row">`, then rebuilt. RED: `9 failed`, `6 passed`. Every axe case reports `"id": "empty-table-header"` on `<th scope="row" class="px-4 py-3 text-left text-sm font-semibold text-text-primary"></th>`. Restored with `cp`, `CMP_OK_N8B`. GREEN: `15 passed`.
- **Cleanup:** server stopped by PID, `run.sh down` printed `down complete`, `docker ps -q` returned 0. No PROD or shared-TEST access.

PROOF-01 (V-2) for this plan is now recorded. The reflow gate is proven by N8-A′, and the axe gate by N8-B.
