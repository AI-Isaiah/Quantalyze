---
phase: 291-fxconvert-every-non-usd-account-counts-in-usd-and-a-day-with
plan: 09
subsystem: ui
tags: [fx, eur, profile-key-row, departed-history, e2e-axe]
status: complete
requires:
  - phase: 291-03
    provides: formatEur
  - phase: 291-05
    provides: FX_MAX_CARRY_DAYS and the btc_close-only dated filter in UnpricedAccountNote
provides:
  - "balanceSegment EUR arms (UI-SPEC S9 rows)"
  - "DepartedAnchor unusable unit, and the EUR arm of the native_unpriced sentence"
  - "R-8 pin: AllocationDashboardV2.eur-dated.test.tsx"
  - "e2e/profile-eur-key-axe.spec.ts in the e2e-seeded spec list"
affects: [PR-B, PR-UI]
requirements-completed: [FX-02, FX-06]
plan_head_before: 1f1b03f33a4f88c44c3104e242e3a7426d7e9229
plan_head_after: faab8b2b732e4d686c3d87582dc86b3c4031b17a
actuals:
  tokens: 4385
  tasks: 3
  commits: 5
tech-stack:
  added: []
  patterns:
    - "the key's unit picks the wording: EUR names the ECB fixing, BTC and no unit keep the shipped sentence"
key-files:
  created:
    - "src/app/(dashboard)/allocations/AllocationDashboardV2.eur-dated.test.tsx"
    - e2e/profile-eur-key-axe.spec.ts
  modified:
    - src/components/exchanges/AllocatorExchangeManager.tsx
    - src/components/exchanges/AllocatorExchangeManager.native-balance.test.tsx
    - src/lib/departed-history.ts
    - src/lib/departed-history.test.ts
    - .github/workflows/ci.yml
    - src/__tests__/e2e-seeded-hydration-guard.test.ts
key-decisions:
  - "DepartedAnchor's unit is optional and set only when the payload carries a well-formed code, so the shipped anchor-shape arms stay unedited"
coverage:
  - id: D1
    description: "A EUR key row reads euros, the USD value and the ECB fixing day, or why it has no USD value"
    requirement: "FX-02"
    verification:
      - kind: unit
        ref: "src/components/exchanges/AllocatorExchangeManager.native-balance.test.tsx#a EUR key's balance (291 FX-02)"
        status: pass
    human_judgment: false
  - id: D2
    description: "A departed EUR key with native_unpriced names the missing ECB fixing; BTC and no unit keep the shipped sentence"
    requirement: "FX-02"
    verification:
      - kind: unit
        ref: "src/lib/departed-history.test.ts#291 FX-02: a EUR key whose last day has no ECB fixing"
        status: pass
    human_judgment: true
    rationale: "The plan marks the rendered card as the founder's UAT (backstop)."
  - id: D3
    description: "No sentence naming a EUR key says 'no BTC close' (R-8)"
    requirement: "FX-06"
    verification:
      - kind: unit
        ref: "src/app/(dashboard)/allocations/AllocationDashboardV2.eur-dated.test.tsx"
        status: pass
    human_judgment: false
  - id: D4
    description: "axe on /profile?tab=exchanges with a EUR key reports no violation"
    requirement: "FX-02"
    verification:
      - kind: e2e
        ref: "e2e/profile-eur-key-axe.spec.ts"
        status: unknown
    human_judgment: false
duration: 15min
completed: 2026-12-22
---

# Phase 291 Plan 09: EUR wording on the key row and departed card Summary

**A EUR key is now described in euro words (ECB fixing, never a BTC close) on the Profile key row and the departed-history card, and a render pin keeps "no BTC close" off any My allocation sentence that names it.**

This plan is PR-B and is HELD until 155.2 passes (P-12). PR-B never merges before PR-UI (R-8); the ship step states that in the PR-B body.

## For the orchestrator

1. **Decision taken, keep or reverse.** The plan says the unusable anchor gains `unit: string | null`. An always-present `null` would contradict the shipped arms that assert the exact anchor shape with `toEqual`, so the field is `unit?: string` and is set only when a code is read (deviation 2).
2. **Decision taken on a shipped pin.** `SEEDED_SPEC_COUNT` moved 28 to 29 (deviation 1). `origin/main` still reads 28; if another change adds a seeded spec before PR-B is rebased, this pin will conflict.
3. **A wrong sentence remains outside this plan.** A departed Bybit key unpriced for want of an ECB fixing has no `native_unit` on its row, so its card still says "no BTC close". Logged in `deferred-items.md`, owner: the plan 291-06 Bybit derive. Read from the code, not reproduced. The EUR-denominated MT5 case does carry `native_unit` (`job_worker.py`, `_native_usd_inputs`), once 291-12 makes EUR a priced MT5 unit.
4. **The R-8 pin has been proven against today's dated note only (N9-D).** This branch has no S1 line, so its S1 state gets its first run when 291-13 lands.

## Task commits

| Task | Commit | Subject |
|------|--------|---------|
| 1 RED | `4bf75bad2` | test(291-09): add failing arms for a EUR key's balance on the Profile key row |
| 1 GREEN | `68256ccd0` | feat(291-09): state a EUR key's balance in euros with its ECB fixing on the Profile key row |
| 2 RED | `b7dfe9257` | test(291-09): add the failing departed EUR arm and the pin that a EUR key is never told a BTC close is missing |
| 2 GREEN | `33b5120ba` | feat(291-09): name the missing ECB fixing on a departed EUR key's history card |
| 3 | `faab8b2b7` | test(291-09): run axe on the Profile exchanges tab with a EUR key in the seeded lane |

## Step 0 baseline and RED readings

`node scripts/verify-plan-anchors.mjs` on this plan: `OK: 1 plan file(s), no stale claims.`

HEAD baseline, `vitest run src/components/exchanges src/lib/departed-history.test.ts`:
`Test Files  9 passed (9)` / `Tests  346 passed (346)`.

- Task 1 RED: `Tests  2 failed | 13 passed (15)`; received `MT5 · Read-only · Balance 400,000.00 EUR · ≈ $440,000 at Mar 15, 2027 close`.
- Task 2 RED: `Tests  1 failed | 62 passed (63)`; the departed EUR arm received the BTC sentence. The R-8 pin passed on top of 291-05's filter, as the plan expects; N9-D proves it can fail.

## PROOF-01 records

Each neuter ran on a byte backup in a `mktemp -d` directory outside the repo. Vitest ran with `--maxWorkers=2` under `lockf`.

**N9-A**
- Edit: in `AllocatorExchangeManager.tsx`, the EUR priced title replaced by the shipped BTC template.
- Command: `vitest run src/components/exchanges/AllocatorExchangeManager.native-balance.test.tsx`
- RED: `× priced: the euro amount, the USD value at the ECB fixing day, with the fixing title`
  `Expected: "Converted from EUR at the ECB fixing of Mar 15, 2027."`
  `Received: "Converted from EUR at the stored daily BTC close for Mar 15, 2027."`
  `Tests  1 failed | 14 passed (15)`
- Restore: `cmp OK (manager restored)`
- GREEN: `Tests  15 passed (15)`

**N9-B**
- Edit: in `src/lib/native-price-inputs.ts`, `FX_MAX_CARRY_DAYS = 4;` set to `5;`.
- Command: same as N9-A.
- RED: `× unpriced: the euro amount alone, and the title names the missing ECB fixing`
  `Expected: "No USD value yet: no ECB fixing from that day or the 4 days before it is stored."`
  `Received: "No USD value yet: no ECB fixing from that day or the 5 days before it is stored."`
  `Tests  1 failed | 14 passed (15)`
- Restore: `cmp OK (lib restored)`
- GREEN: `Tests  15 passed (15)`

**N9-C**
- Edit: in `departed-history.ts`, `anchor.unit === "EUR"` changed to `anchor.unit === "NEVER"`, so every unit gets the BTC sentence.
- Command: `vitest run src/lib/departed-history.test.ts`
- RED: `× 291 FX-02: a EUR key whose last day has no ECB fixing names the fixing, and a BTC or unnamed unit keeps the BTC sentence`
  `Expected: "History not available: no ECB fixing from this account's last day or the 4 days before it is stored, so its last balance cannot be priced in USD."`
  `Received: "History not available: no BTC close is stored for this account's last day, so its last balance cannot be priced in USD."`
  `Tests  1 failed | 61 passed (62)`
- Restore: `cmp OK (departed-history restored)`
- GREEN: `Tests  62 passed (62)`

**N9-D**
- Edit: in `AllocationDashboardV2.tsx`, `&& a.input === "btc_close"` removed from the dated filter.
- Command: `vitest run "src/app/(dashboard)/allocations/AllocationDashboardV2.eur-dated.test.tsx"`
- RED: `× no sentence naming the euro key says 'no BTC close', while the BTC key's sentence still does`
  received `"The total leaves out BTC desk and MT5 euro account for Oct 8, 2026: no BTC close is stored for that day yet, so they cannot be priced in USD. It is priced once that day's BTC close is stored."`
  `Tests  1 failed (1)`
- Restore: `cmp OK (dashboard restored)`
- GREEN: `Tests  1 passed (1)`

## Verification

- Affected set (79 files: the 39 tests that name `ci.yml`, the tests that name `departed-history` or `AllocatorExchangeManager`, the display-sign, degrade-scan and literal-pin censuses, and the new pin): `Test Files  79 passed (79)` / `Tests  4388 passed | 22 skipped (4410)`.
  - The 22 skips are env-gated and not from this plan: 16 in `retention-crons.test.ts`, 4 in `delete-allocator-api-key-rpc.test.ts`, 1 in `gdpr-export.test.ts`, 1 in `gitleaks-allowlist.test.ts`.
- Three more tests that walk the tree or name `e2e/` paths (`observ12-fixtures-presence`, `strategy-route-redirects`, `my-strategies-retired`): `Test Files  3 passed (3)` / `Tests  24 passed (24)`.
- `tsc --noEmit`: exit 0.
- `npm run lint`: exit 0, `4 problems (0 errors, 4 warnings)`, all in files this plan did not touch.
- `eslint e2e/profile-eur-key-axe.spec.ts`: exit 0 (`npm run lint` covers `src/` only).
- `playwright test --list e2e/profile-eur-key-axe.spec.ts`: `Total: 1 test in 1 file`.
- Grep criteria: `Converted from EUR at the ECB fixing of` 1, `at the stored daily BTC close for` 1, `no ECB fixing from this account's last day` 1.
- Full suite: not run locally (machine load); left to CI on the PR.

## The e2e spec has not run

It can only run in the seeded CI lane. It runs in the `e2e-seeded` job of `.github/workflows/ci.yml`, step `Run seed-gated specs (MA-8 / BLOCK-3)`. That job is skipped on docs-only changes, on fork PRs, and when `vars.E2E_TEST_DB_CONFIGURED` is not `'true'`. Run id and result: not available yet; record them at ship time against the PR-B head SHA.

`e2e/axe-app-wide.spec.ts` on this branch does not mention the profile route, so a violation already on that tab could show up first in this spec.

## Deviations from Plan

**1. [Rule 3 - Blocking] The spec is selected by an explicit list, so two files outside `files_modified` changed**
- `ci.yml` gained one line (the plan allows it), and `SEEDED_SPEC_COUNT` in `src/__tests__/e2e-seeded-hydration-guard.test.ts` moved 28 to 29, as that pin's comment requires.
- For the same guard, the spec takes `test` from `./helpers/hydration-guard`.
- Commit: `faab8b2b7`.

**2. `DepartedAnchor` unit is `unit?: string`, not `unit: string | null`**
- A property that is always present would be `null` on rows with no unit, and the shipped arms assert the exact anchor shape with `toEqual`. Reasoned from `toEqual` semantics, not run. Behaviour is as planned: an absent unit reads as BTC.

**3. Plan claim that did not hold: the seed helper exposes no admin client**
- `seed-test-project.ts` exports no admin client. The spec uses `getCleanupAdmin()` from `cleanup-test-project.ts`, writes the EUR columns through `insertApiKeyViaRpc`'s `extras`, and cleans up with `cleanupTestAllocator` (cascade). The fixed past day is `2026-03-13`.

**4. Commands**
- `npm ci` skipped: `node_modules` is present and matches the lockfile (orchestrator instruction).
- The plan's directory-wide test commands were narrowed to the affected set and run under `lockf` with `--maxWorkers=2`.
- A `.vitest/` output directory created by one of my JSON-reporter runs was removed.

## Known Stubs

None.

## Self-Check: PASSED

The two created files exist, and the five task commits are ancestors of HEAD.
