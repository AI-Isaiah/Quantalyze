---
phase: 285-upkeep-the-held-lint-and-rate-limit-upgrades-ship-or-stay-he
audited_at: 2026-12-09
asvs_level: 2
block_on: high
verdict: SECURED
threats_total: 26
threats_closed: 26
threats_open: 0
open_non_blocking: 2
---

# Phase 285 UPKEEP - Security Audit

**Verdict: SECURED** (26/26 threat rows closed, `threats_open: 0`). Two non-blocking residuals are recorded below. Neither is a missing mitigation; both are caveats the plans or reviews declared.

Audited at the phase branch HEAD `907836afd` against the diff `7c6362819..HEAD` excluding `.planning` (45 files). Implementation files were read only. No ASVS level is set in config; level 2 depth was applied (the mitigation must address the vector at the right boundary, not just exist).

## T-285-SC - supply chain (the three installs)

Closed in every plan. These three packages are the only new code entering the tree.

| Check | Evidence |
|---|---|
| Founder ruling exists and names exact versions | `285-CONTEXT.md` "Package-legitimacy ruling (founder, 2026-12-07)": `@upstash/ratelimit@2.2.4`, `@upstash/redis@1.41.1`, `eslint-config-next@16.5.0`; any other version needs a new ruling |
| Installed versions match the ruling | `package.json:37-38` `^2.2.4` / `^1.41.1`; `eslint-config-next` exact `16.5.0`; `package-lock.json` resolves 2.2.4 / 1.41.1 / 16.5.0 |
| Registry and integrity | every changed lockfile entry has `integrity` and a `resolved` URL on `registry.npmjs.org`; a diff scan for non-registry `resolved` URLs found none |
| No packages added or removed | the lockfile diff has no `node_modules/...` key additions or removals (version bumps only); `eslint-plugin-react-hooks` 7.0.1 to 7.1.1 and `@next/eslint-plugin-next` 16.5.0 are the expected transitives |
| No install scripts | `hasInstallScript` appears on no added line and on none of the seven bumped entries; `npm view` for each of the three shows no `install`, `preinstall` or `postinstall` script |
| Provenance (re-measured during this audit) | `npm view` on all three: `dist.attestations.provenance.predicateType = https://slsa.dev/provenance/v1`, publisher account is the CI runner, repos `upstash/ratelimit-js`, `upstash/redis-js`, `vercel/next.js` |
| Banned list | `node scripts/check-banned-packages.mjs`: "clean (0 banned packages found)" |
| Plans 04-07 (scratch harness) | no `package.json` or lockfile change attributable to them |
| Plans 01 and 03 (accept) | no install ran; 03 only reinstalls the lockfile 02 committed |

## Threat register

| Threat ID | Plan | Severity | Disposition | Status | Evidence |
|---|---|---|---|---|---|
| T-285-01 | 01 | medium | mitigate | CLOSED | `public/.well-known/security.txt` `Expires: 2027-11-01T00:00:00.000Z`; `TODOS.md` entry re-booked with renew-by 2027-10-01; `src/__tests__/security-txt.test.ts` passes (re-run in this audit) |
| T-285-02 | 01 | low | mitigate | CLOSED | the file's diff is one line (Expires); Contact, Canonical, Policy and Preferred-Languages unchanged |
| T-285-SC | 01 | high | accept | CLOSED | no install in the plan; diff shows no package change attributable to it |
| T-285-03 | 02 | high | mitigate | CLOSED | `src/lib/upstash-ratelimit.pin.test.ts` pins the 5 s default-timeout sentinel, cacheBlock and the reset scan against the real 2.2.4 library; round-2 neuters made the WR-01 and WR-02 pins go RED (`285-REVIEW-r2.md`), round 3 clean. Posture code untouched: `ratelimit.ts` and `resilient-fetch.ts` changed by comments only. `checkLimit` still fail-closes (`ratelimit_misconfigured`, 503) in production on any store throw, and `LIMITER_TIMEOUT_REASON` (`ratelimit.ts:530,599`) still gates the recorded fail-open arm |
| T-285-04 | 02 | low | mitigate | CLOSED | fixtures are `pin-test-token` and `pin-test.upstash.io`; `fetch` stubbed with `vi.stubGlobal` before each client is built; no real credential read |
| T-285-05 | 02 | medium | mitigate | CLOSED (caveat carried) | `285-COVERAGE.md` and `285-02-SUMMARY.md` record the lane green as NOT exercising the flag, and carry "a real Upstash instance (the local env's) accepts the flag; that it is PROD's exact instance is not independently confirmed". See R-1 |
| T-285-SC | 02 | high | mitigate | CLOSED | see the supply-chain table |
| T-285-06 | 03 | high | mitigate | CLOSED | sentinel and `reason` discriminator re-read on 2.2.4 and unchanged; hand-typed SEAMRIM-04 arms byte-identical (03 SUMMARY); library-side answer pinned by 02 |
| T-285-07 | 03 | medium | mitigate | CLOSED | the dependabot config: the npm `@upstash/ratelimit` ignore is removed (6 lines) and the pip `rpyc` ignore remains; the pin test is the forcing point for a future bump, and the out-of-repo citation keeps its "re-read, do not fix the numbers" instruction in `resilient-fetch.ts` |
| T-285-SC | 03 | high | accept | CLOSED | no install in the plan; `npm ci` of the committed lockfile only |
| T-285-08 | 04 | medium | mitigate | CLOSED | the five ScenarioComposer test files pass unedited, plus one added test (`ScenarioComposer.test.tsx`, +75) for the peer-rank invariant; round 2 verified it RED under the N2a neuter |
| T-285-09 | 04 | medium | mitigate | CLOSED | `eslint.config.mjs` unchanged over the phase; no net-new `eslint-disable` (3 removed, 1 relocated within `ScenarioComposer.tsx`); no new zero-delay `setTimeout` in the diff |
| T-285-SC | 04 | medium | mitigate | CLOSED | no repo install |
| T-285-10 | 05 | medium | mitigate | CLOSED | `AllocatorMatchQueue.tsx:219-300` keeps `loadIdRef` latest-wins on the handler path and a per-effect `cancelled`. Test reach is thinner than the plan stated, see R-2 |
| T-285-11 | 05 | medium | mitigate | CLOSED | `KeyPermissionBadge.tsx:147-260` keeps invalidate-before-refetch and a per-effect `cancelled` on every post-await write |
| T-285-SC | 05 | medium | mitigate | CLOSED | no repo install |
| T-285-12 | 06 | medium | mitigate | CLOSED | cancelled state derived from its inputs; review WR-01 (resurrected line, focus) fixed and verified RED under three neuters in round 2; `ConnectKeyStep.test.tsx` +53 |
| T-285-13 | 06 | medium | mitigate | CLOSED | clobber guard kept in the `CsvUploadStep.tsx` render-time backfill (comment at `:262-264`); 06 SUMMARY N2 shows its test goes RED without it |
| T-285-SC | 06 | medium | mitigate | CLOSED | no repo install |
| T-285-14 | 07 | high | mitigate | CLOSED | `discovery/layout.tsx` and `recommendations/page.tsx`: exactly one `if (!attestedAt)` return after the try/catch; `attestedAt` starts `null` and is set only on the no-error branch, so an error or a throw cannot reach the children. `requireRolePage` stays outside the try (a NEXT_REDIRECT is not swallowed); `dynamic = "force-dynamic"` retained. `layout.test.tsx` (+123) and `page.attestation-gate.test.tsx` (+139) exist and pass; round-2 neuters (neuter the final return; set `attestedAt` in the error branch and in the catch) went RED |
| T-285-15 | 07 | low | accept | CLOSED | the changed edge is recorded in `285-07-SUMMARY.md` ("Recorded changed edge (cross-tab, T-285-15, accepted)"); `cross-tab.ts` returns `isHydrated: !enabled \|\| isHydrated` |
| T-285-16 | 07 | low | mitigate | CLOSED | `?share=1` server snapshot kept `false`; FactsheetView consumers pass unedited (per SUMMARY) |
| T-285-SC | 07 | medium | mitigate | CLOSED | no repo install |
| T-285-17 | 08 | high | mitigate | CLOSED | `eslint.config.mjs` byte-unchanged over the phase; no net-new suppression directive; severities not downgraded, so the TODOS "do NOT downgrade" clause holds |
| T-285-18 | 08 | medium | mitigate | CLOSED | `npm ci` proof and a changed-package list in `285-08-SUMMARY.md`; `check-banned-packages` clean (re-run here); banned-packages and critical-regressions tests 282/282 per the summary |
| T-285-SC | 08 | high | mitigate | CLOSED | see the supply-chain table |

Ledger: 23 `mitigate`, 3 `accept` (T-285-SC in plans 01 and 03, and T-285-15). All closed.

## Areas asked for

- **Rate limiter posture on 2.2.4.** No behavioural line changed. The fail-closed catch and the recorded fail-open timeout arm are as before, and the 2.2.4 answers they depend on are pinned against the real library. The phase also corrected a wrong comment, not code: the library does have a one-token decrement (`limit(id, { rate: -1 })`) on both versions, so the no-refund rule is a decision.
- **Attestation gates.** Fail-closed by construction (T-285-14). I read the control flow, not only the tests.
- **Credentials.** None found in the code diff or the 285 phase artifacts: no tokens, no PROD Supabase ref (it appears only in `src/lib/test-safety.ts`, untouched), no real Upstash host, no home paths, no email addresses. The one `@`-form string in `285-02-SUMMARY.md` is a repository URL.
- **Dependabot.** The npm `@upstash/ratelimit` ignore is gone and the pip `rpyc` ignore stays. Automatic bumps of the package resume, and the pin test is what turns a changed answer red.
- **Non-phase planning files touched:** `.planning/REQUIREMENTS.md` and `.planning/ROADMAP.md` only.

## Open items (non-blocking, not counted in `threats_open`)

- **R-1 (medium; T-285-03 / T-285-05 residual): PROD's Upstash instance is not confirmed to accept `allow-key-locking`.** Restated from `285-REVIEW-rl.md` WR-03, because no artifact records the reading yet. If PROD's instance refused the flag, every rate-limited route would answer 503 in production and the breaker would silently never trip. The declared mitigation (caveat carried, pin test) is present; what is missing is a ship-time measurement. Do one of: (a) the founder confirms the Production `UPSTASH_REDIS_REST_URL` hostname matches the local env's, compared out of band and not written into tracked text; or (b) within minutes of the PR-B deploy, one request to a rate-limited production route returns non-503 and Sentry shows no `[ratelimit] check failed` or `seam-breaker:record` events. Record it in the SUMMARY. On failure, revert the merge. The CHANGELOG entry must carry the caveat verbatim and quote no credential-shaped literal.
- **R-2 (medium; T-285-10): test reach for `AllocatorMatchQueue` latest-wins is thinner than the plan stated.** `285-05-SUMMARY.md` records that neuters N2 and N3 found no test that fails if the id checks are removed or `await load()` becomes `void load()`. The guard code is present, so the mitigation exists, but it rests on code review plus 35 behaviour tests. The page is admin-only. Recommended follow-up: a pin, booked only if the founder treats it as data-integrity (the repo's TODOS rule).

## Informational

- `285-08-SUMMARY.md` says `node-releases` 2.0.57 to 2.0.67; `package-lock.json` resolves 2.0.68. Documentation drift only; the entry has registry `resolved` and `integrity`.
- `npm ci` was proven on Node 25.8.1 and npm 11.11 only; CI uses Node 22. The first CI run on the PR is the proof, as the summary states.
- Unregistered threat flags: none. Every SUMMARY `## Threat Flags` section reads "None", and the diff shows no new endpoint, auth path or schema.
