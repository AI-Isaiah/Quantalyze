# Phase 285: UPKEEP — the held lint and rate-limit upgrades ship or stay held with a measured reason, and security.txt is renewed - Context

**Gathered:** 2026-12-07
**Status:** Ready for planning

<domain>
## Phase Boundary

Three upkeep items, each closed by its requirement and nothing more:

- LINT-01: `eslint-config-next` moves to 16.4.2 or later. Its `eslint-plugin-react-hooks` lands at 7.1.x. `npm run lint` exits 0 because every flagged `src/` site is fixed. No rule severity in `eslint.config.mjs` changes, and no new `eslint-disable` comment or file-scoped `off` block appears. Either of those is a downgrade by another name.
- UPKP-03: whether PROD's Upstash accepts the `allow-key-locking` script flag is read against the real service. Then either the new `@upstash/ratelimit` ships, with the `.github/dependabot.yml` ignore removed in the same PR, or the 2.0.8 hold stays with the measured reason.
- UPKP-04: `public/.well-known/security.txt` gets a fresh `Expires`, less than a year ahead of the edit. The other fields are re-measured against the live file, and the TODOS entry is re-booked for the next renewal.

Phase 285 is pure infrastructure, so the discuss step was skipped. Phase-boundary source: ROADMAP `### Phase 285` and REQUIREMENTS LINT-01, UPKP-03 and UPKP-04.

</domain>

<decisions>
## Implementation Decisions

### Claude's Discretion
All implementation choices are at Claude's discretion, because this is a pure infrastructure phase. They are bound by the requirement texts and these measured constraints:

- `eslint-config-next` version: pick the one matching the installed `next`, which the lockfile pins at 16.5.0. That means `eslint-config-next@16.5.0`, pinned exactly the way 16.3.8 is pinned today. Do not chase the latest release.
- LINT-01 sites are fixed at their root, following the React guidance for each rule: derive state instead of setting it in an effect, move ref reads out of render, keep render pure, and so on. They are never suppressed. Each fix changes component runtime behaviour, so every touched component's tests must run.
- UPKP-03 cannot close until the founder's PROD read comes back, because the agent cannot read PROD Upstash credentials. The secret-read guard blocks the env files, and it must not be routed around. The founder runs one read-only, keyless EVAL; the command is recorded in specifics. Until that output arrives, the UPKP-03 plan is a checkpoint. ⭐ 2026-12-07: superseded. The read came back (see "Founder read result" below), so UPKP-03 is no longer a checkpoint.
- Ship shape: split into separate PRs, so the wide lint diff does not hold the two small items in the merge queue. security.txt can ship alone and first.

</decisions>

<code_context>
## Existing Code Insights

### LINT-01: measured 2026-12-07 at origin/main `7c6362819`
- Today: `eslint-config-next` is 16.3.8 (exact pin in `package.json`), `eslint-plugin-react-hooks` resolves to 7.0.1, and `next` is installed at 16.5.0. `npx eslint --no-cache src/` gives 0 errors and 4 warnings.
- The bump was measured by installing `eslint-config-next@16.5.0` with save-exact in a throwaway worktree state, which resolved react-hooks to 7.1.1:
  - 69 errors (not the 64 read on 2026-10-30), in 27 files:
    - `set-state-in-effect`: 22
    - `refs`: 20
    - `immutability`: 10
    - `preserve-manual-memoization`: 8
    - `purity`: 5
    - `error-boundaries`: 4
  - Errors per file:
    - `src/app/(dashboard)/allocations/components/ScenarioComposer.tsx`: 19
    - `src/app/(dashboard)/allocations/widgets/performance/EquityChart.tsx`: 7
    - `src/components/admin/AllocatorMatchQueue.tsx`: 7
    - `src/lib/storage/cross-tab.ts`: 6
    - 2 each:
      - `ContributionWizardOverlay.tsx`
      - `factsheet/[id]/v2/page.tsx`
      - `ComputeJobsTable.tsx`
      - `KeyPermissionBadge.tsx`
      - `BridgeOutcomeNoteSection.tsx`
      - `HoldingNoteRow.tsx`
      - `StrategyTable.tsx`
    - 1 each:
      - `BridgeDrawer.tsx`
      - `OutcomesWidget.tsx`
      - `discovery/layout.tsx`
      - `recommendations/page.tsx`
      - `WizardClient.tsx`
      - `ConnectKeyStep.tsx`
      - `CsvUploadStep.tsx`
      - `MetadataStep.tsx`
      - `SyncPreviewStep.tsx`
      - `factsheet/[id]/v2/FactsheetView.tsx`
      - `MatchEvalDashboard.tsx`
      - `MatchQueueIndex.tsx`
      - `MandateSlider.tsx`
      - `PortfolioImpactPanel.tsx`
      - `ApiKeyManager.tsx`
      - `StrategyForm.tsx`
  - Re-measure at plan time and again after every re-pick from origin/main, because parallel phases merge code linted under the old plugin.
- `npm run lint` is more than eslint. It is `eslint --no-cache src/`, then 5 tsx check scripts: admin-route manifest, route contract, planning hygiene, canonical domain and demo credential digests. Whole-repo `npx eslint .` already has errors under `tools/` and elsewhere; it is not the gate.
- `npm install` printed an `EBADENGINE` warning on the bump; check which package raised it.

### UPKP-03: measured 2026-12-07
- `package.json` carries `"@upstash/ratelimit": "^2.0.8"`, but the lockfile resolves 2.0.8. The hold is the lockfile plus the ignore entry in `.github/dependabot.yml`, whose comment names UPSTASH-RATELIMIT-KEY-LOCKING-01.
- Published releases after 2.0.8: 2.1.0, 2.2.0, 2.2.1, 2.2.2, 2.2.3 and 2.2.4. The latest, 2.2.4, was released 2026-11-30.
- ⚠️ The premise has shifted since #951. In 2.2.4's `dist/index.js`, `safeEval` prepends `#!lua flags=allow-key-locking` only when the client's `baseUrl` hostname ends in `.upstash.io` or `.kv.vercel-storage.com`. It does so on the evalsha, then NOSCRIPT, then eval-with-source path. For any other host it calls plain `eval` without the shebang.
  - So the `frontend-seam-redis` lane, which runs SRH on localhost, probably goes green on 2.2.4 unchanged, and never sends the flag.
  - That green is NOT evidence about PROD. Treating it as a close is the "lane skipped or relaxed" non-close in a new shape.
  - Run the lane on 2.2.4 to confirm it, and record that it does not exercise the flag.
- Lane: `frontend-seam-redis` in `.github/workflows/ci.yml` runs `redis:7-alpine` plus `hiett/serverless-redis-http`. Both are pinned by digest and must stay identical to `docker-compose.redis-test.yml`. It runs `tests/redis/**`.
- Ratelimit users:
  - `src/lib/ratelimit.ts`, with `src/lib/ratelimit.test.ts`
  - `src/app/api/debug-key-flow/rate-limit.ts`
  - `src/app/api/portfolio-optimizer/route.ts`
  - the seam tests under `src/app/api/**/route.seam.test.ts`
  - `src/test/helpers/upstash-breaker.ts`
- The breaker runbook, `docs/runbooks/seam-breaker.md`, documents the REST wire form: POST to the base URL with a Bearer token. The founder command below follows it.

### UPKP-04: measured 2026-12-07 18:36Z
- The live `https://quantalyze.xyz/.well-known/security.txt` answers 200 and is byte-identical to the repo file:
  - `Contact: https://quantalyze.xyz/contact?topic=security` (200)
  - `Expires: 2027-04-10T00:00:00.000Z`
  - `Canonical: https://quantalyze.xyz/.well-known/security.txt`
  - `Policy: https://quantalyze.xyz/security` (200)
  - `Acknowledgments: https://quantalyze.xyz/security#acknowledgments`. The page carries `id="acknowledgments"`.
- `src/__tests__/security-txt.test.ts` already has upper- and lower-bound arms: future, and under 365 days. PROOF-01 RED comes from a neutered copy, for example `Expires` more than a year out, then a restore from a byte backup.
- TODOS entry `### SECURITY-TXT-EXPIRES-01` is re-dated for the next renewal, not deleted.
- `[DEPS-REACT-HOOKS-7.1-LINT]` is deleted when LINT-01 ships.
- `UPSTASH-RATELIMIT-KEY-LOCKING-01` is deleted if the bump ships, or rewritten with the measured reason if the hold stays.

</code_context>

<specifics>
## Specific Ideas

UPKP-03 founder step: read-only, keyless, writes nothing. The founder runs it with PROD's `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` exported:

```
curl -s -X POST "$UPSTASH_REDIS_REST_URL" -H "Authorization: Bearer $UPSTASH_REDIS_REST_TOKEN" -d '["EVAL","#!lua flags=allow-key-locking\nreturn 1","0"]'
curl -s -X POST "$UPSTASH_REDIS_REST_URL" -H "Authorization: Bearer $UPSTASH_REDIS_REST_TOKEN" -d '["EVAL","return 1","0"]'
```

- Accepted: the first prints `{"result":1}`.
- Refused: an error such as `Unexpected flag in script shebang`.
- The second command is the control.
- Record the outputs verbatim in the plan SUMMARY.

**Founder read result, 2026-12-07. The coordinator relayed it verbatim:**

```
flagged:
{"result":1}
control:
{"result":1}
```

- The service ACCEPTS `#!lua flags=allow-key-locking`.
- **Caveat that every artifact citing this result must carry:**
  - The founder ran the probes with `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` taken from the repo's local env file, not with values read from the production environment.
  - The host is a real `*.upstash.io` instance.
  - That it is PROD's exact instance is NOT independently confirmed.
  - Write it as "a real Upstash instance (the local env's) accepts the flag", never as "PROD measured".
- **Consequence for planning:** UPKP-03 takes the SHIP branch:
  - Bump `@upstash/ratelimit` to 2.2.4 and remove the dependabot ignore in the same PR.
  - Record the lane going green on 2.2.4 as NOT exercising the flag. The Upstash read is the evidence for the shebang path.
  - Carry the caveat into the SUMMARY, the CHANGELOG entry and the TODOS deletion note.

</specifics>

<deferred>
## Deferred Ideas

None. Discussion stayed within phase scope.

</deferred>

## Package-legitimacy ruling (founder, 2026-12-07)

The founder approved all three packages on 2026-12-07, via AskUserQuestion: "Approve all three (Recommended)". The coordinator relayed the ruling.

- `@upstash/ratelimit@2.2.4`
- `@upstash/redis@1.41.1`
- `eslint-config-next@16.5.0`

The read-only evidence shown with the request:

- Each package is an existing dependency moving forward a version.
- Each carries SLSA v1 provenance from the vendor's official repo (upstash/ratelimit-js, upstash/redis-js, vercel/next.js).
- The maintainers are the vendor's own accounts.
- None has an install, preinstall or postinstall script.

This ruling answers the blocking-human legitimacy checkpoints in Task 1 of 285-02 and Task 1 of 285-08. The executor still runs that task's read-only evidence commands and records them in its SUMMARY. It then treats the checkpoint as answered "approved" and installs exactly these versions. Any other version needs a new ruling.
