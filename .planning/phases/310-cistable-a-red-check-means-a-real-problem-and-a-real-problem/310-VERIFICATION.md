---
phase: 310-cistable-a-red-check-means-a-real-problem-and-a-real-problem
verified: 2026-12-23T00:45:00Z
status: gaps_found
score: 4/6 success criteria verified
verified_at_sha: 43425632b6c9e4db4042cb053c1559ba044d7421
drift_subjects:
  - .github/workflows/ci.yml
  - .github/workflows/nightly.yml
  - .github/workflows/prod-prober.yml
  - lighthouserc.json
  - scripts/lighthouse-supabase-stub.cjs
  - scripts/probe-alert.mjs
  - scripts/npm-audit-findings.mjs
  - scripts/prod-prober/incident.mjs
  - scripts/ci-pinned-bin.sh
  - scripts/secret-scan.sh
  - scripts/local-stack/run.sh
  - analytics-service/routers/cron.py
  - analytics-service/services/ops_alert.py
  - analytics-service/tests/test_probe_alert.py
  - analytics-service/tests/test_csv_validation_off_event_loop_170_1.py
  - src/app/(marketing)/page.tsx
  - src/app/(marketing)/page.stat-errors.test.tsx
behavior_unverified: 0
overrides_applied: 0
gaps:
  - truth: "SC1, second half: the `/` floor is re-derived from several measured runs and is not lower than before"
    status: partial
    reason: "Open and known. At the verified commit lighthouserc.json still has minScore 0.82, which passes a page that waits 7 s (it scores 0.91). The new floor was an uncommitted edit (0.95) when this was written."
    artifacts:
      - path: "lighthouserc.json"
        issue: "minScore 0.82 at the verified commit"
    missing:
      - "Commit the new floor; it must be above 0.91 and not above what a slow runner reaches"
  - truth: "SC6: every changed gate is GREEN after restore, on CI"
    status: partial
    reason: "Open and known. No CI run is bound to the verified commit. The last run of PR #1589 (51203760958, on the commit before) is red in three jobs, not two: python, frontend-test (2) and sql-mutation, which hit its 20 minute ceiling."
    artifacts:
      - path: ".github/workflows/ci.yml"
        issue: "sql-mutation cancelled after 20 min 9 s with no defect; the phase does not touch that job"
    missing:
      - "One green CI run on the final head of PR #1589, sql-mutation, frontend-coverage and test-db-drift included"
human_verification:
  - test: "After PR #1589 is deployed, look at the first hourly prober run and the first nightly run"
    expected: "One Sentry mail for the standing MT5 transport defect and one for the two npm advisories, then none on the following runs. If an issue labelled probe-alert-undelivered opened before the deploy, it closes itself."
    why_human: "The tests use a fake Sentry and a fake GitHub. That the mail arrives depends on the live service key, the live Sentry rule and an inbox."
  - test: "Accept or refuse the narrower reading of SC3 for the Supabase CLI (D-08)"
    expected: "A decision. The five ci.yml lanes use the cached binary with a pinned sha256. Eight steps in five other workflows keep supabase/setup-cli, two of them on pull requests."
    why_human: "The criterion names the Supabase CLI without a limit, and D-08 is a decision of the phase agent, not of the founder."
---

# Phase 310: CISTABLE verification

**Goal:** A red check on `main` or a PR points at a defect in the change, and a defect found by a scheduled probe reaches the founder once, when it is new.

**Verified:** 2026-12-23, first verification
**Code:** PR #1589 at `43425632b` (local, not pushed) and PR #1590 at `aa6ad7b38`
**Status:** gaps_found. Both gaps are the two items known to be open. Nothing else blocks.

No test was run for this report. It rests on the code, CI logs and artifacts, the red-proof logs, and small shell checks.

## Success criteria

| # | Criterion | Status | Evidence |
|---|---|---|---|
| 1 | Lighthouse reads from a stub; `/` floor re-derived, not lower | OPEN (floor) | The stub half is verified. In run 51203760958 the job printed `36 Supabase read(s) answered, none unknown`, and `/` answers in 9 to 226 ms instead of 7 s. The floor at the verified commit is still 0.82. |
| 2 | Nightly names each advisory and closes on green; one alert per new finding, none for a standing one | VERIFIED in code | `probe-alert.test.ts` runs both workflows' issue scripts as written in the YAML. Red when planted: N2 to N5, M1 to M8, P1 to P3. The audit step was simulated here with a stand-in `npm`: it names both real advisories and exits 1, calls an empty answer unreadable and exits 1, and exits 0 on a clean answer. Real delivery needs a human check. |
| 3 | Ports reserved, holder logged; CLI and gitleaks pinned and checksum-verified; scan scope unchanged | VERIFIED for `ci.yml` | The CI log shows the seven reserved ports before `starting supabase local stack`, and `: OK` for both archives. Red when planted: N6 to N11. The scan covered 2 of 2 commits on the PR; run here over 1, 5 and 40 real commits it matched git each time. The CLI scope outside `ci.yml` needs a decision. |
| 4 | CSV test has no wall-clock threshold; e2e split only on a measured gain | VERIFIED | The validation waits for an event that only a free loop can set. The 20 s constant is reached only on a failure. N13 turned both call sites red. The split was measured (55 runs, 0.4 min on the median) and not done. |
| 5 | The landing page answers without waiting, with an honest empty state | VERIFIED (PR #1590) | PR #1590 has no stub, so its own Lighthouse run measured the real fault: `/` answered in 11 to 181 ms and scored 1.00, while `/browse` in the same run took 7.05 s and scored 0.91. The figures read as dashes until known, never 0. The new test failed on the old page (`batch2.log`). All 30 checks are green on its head. |
| 6 | Every changed gate shown RED, then GREEN; nothing weakened | OPEN (final CI) | RED: 25 of 25 planted faults, each restored. 24 of the 25 planted spots are still in the verified commit; N1's code was rewritten and M6 proves the same rule. Nothing weakened, see below. The final CI run does not exist yet. |

**Score:** 4/6

## Lighthouse numbers for the new floor

Read independently from the reports of run 51203760958. Every route scored 1.00 in every sample of five attempts (60 samples). The 7 s wait scores 0.91 in all three samples of PR #1590. So a floor above 0.91 fails the fault, and the uncommitted 0.95 does that and leaves 0.05 for a slow runner.

The folder the measuring script stored as the fifth attempt is a byte-identical copy of the fourth. The real fifth artifact was read for this report. The text of the uncommitted floor cites attempts 1 to 4 only, which is right.

## What must not be weakened

| Item | Result |
|---|---|
| Coverage thresholds (`vitest.config.ts`, `--cov-fail-under=80`) | unchanged |
| Mutation floors, runner, subset logic, `sql-mutation` timeout (20) | unchanged |
| Drift gates (`migration-drift-check.yml`, `test-db-drift`, content drift) | unchanged |
| Shared-TEST mutex: key 0 times in `ci.yml`, 7 / 8 / 5 / 1 elsewhere | unchanged |
| `frontend` aggregator: needs list and result loop | identical |
| `ci.yml` job list (25 jobs) and every job timeout | identical |
| `.gitleaks.toml` | unchanged |
| `secret-scan` permissions | narrower: `pull-requests: write` is gone |

The PR changes seven of the 25 `ci.yml` jobs: the five lane jobs, `secret-scan` and `lighthouse-mobile`.

## Threat model of 310-01

| ID | Result | Evidence |
|---|---|---|
| T-310-01 | MITIGATED | The nightly job has no `npm ci` and no npm cache; the key is only in the issue step's `env`. The prober job already held the key before this phase and installs no packages. |
| T-310-02 | MITIGATED | Findings travel by `env` and `JSON.parse`. `normaliseFinding` removes everything that could end the hidden comment or a code span. The route validates probe, findings and run URL, and answers 422 otherwise. |
| T-310-03 | MITIGATED | `sha256sum -c` runs on every use, before `tar`. N8 turned red for a cached and for a fresh archive. |
| T-310-04 | MITIGATED | The self-test runs before the scan. The count must equal git's, and any gitleaks error line is red. N9, N10, N11. |
| T-310-05 | MITIGATED, half as described | The service key guards the route. The window per cause does not limit a caller who varies the findings, because the cause carries a digest of them. Low: only a holder of the key can do it. |

## Findings that are not gaps

1. **WARNING: `sql-mutation` can still go red without a defect.** On PR #1589 it was cancelled at its 20 minute ceiling. The same full corpus took 9 min 43 s on PR #1590 and 19 min 13 s on run 51202683053, so runner speed decides. Of the last 120 completed CI runs, one more was cancelled at the ceiling (50888553924) and three took over 18 minutes. This is the class of red the phase goal names. No criterion covers it and the timeout must not be raised, so it needs an owner. PR #1589 touches `ci.yml`, so both its PR run and its merge push run the full corpus.
2. **INFO: the uncommitted CHANGELOG line about it is not right at the low end.** It says the mutation step takes 12.7 to 17.7 minutes. On PR #1590 the same step took 7 min 57 s for all 1399 arms.
3. **WARNING: CLI downloads outside `ci.yml` can still fail.** `migration-policy.yml` and `migration-drift-check.yml` run on pull requests, and `prod-prober.yml` runs hourly. `setup-cli` compares its download with a checksum file fetched beside it.
4. **INFO: PR #1589 and PR #1590 conflict** in `CHANGELOG.md`, `VERSION` and `package.json` only.
5. **INFO: `/browse` still waits 7 s when Supabase does not answer.** Recorded as deferred in the context. The stub hides it in Lighthouse.
6. **INFO: a visitor who carries a session cookie still waits for the auth check** on `/`, because `Home` awaits it before anything else. Unchanged by this phase; anonymous visitors make no such call.
7. **INFO:** `docs/runbooks/ci-hardening-permissions-c0293.md` still lists the gitleaks action in its table of pins.

No `TBD`, `FIXME` or `XXX` marker is in a changed file.

## To close

1. Commit the floor and push. SC1 is then met if `lighthouse-mobile` is green on that head.
2. A green CI run on that same head, with the skipped and cancelled jobs executed. SC6 is then met.
3. The founder's word on the SC3 scope, and a look at the first real alerts after the deploy.

---

_Verifier: gsd-verifier. Not committed._
