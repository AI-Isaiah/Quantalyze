---
phase: 310-cistable-a-red-check-means-a-real-problem-and-a-real-problem
plan: 01
subsystem: ci
tags: [ci, lighthouse, local-stack, gitleaks, alerts]
requires: []
provides:
  - "POST /api/probe-alert and scripts/probe-alert.mjs: one Sentry alert per new probe finding"
  - "scripts/ci-pinned-bin.sh: checksum-verified Supabase CLI and gitleaks"
  - "scripts/secret-scan.sh: the secret scan and its self-test"
  - "scripts/lighthouse-supabase-stub.cjs"
affects: [nightly, prod-prober, ci]
---

# 310-01: CI flakes removed at their cause, new probe findings alerted once

Shipped as PR #1589. Written, reviewed and proven by the phase agent; two reviewers and the verifier were separate agents.

## What was built

- **Probe alerts.** State in the open issue's body: `seen`, `alerted`, `owed`. A replay over the 469 recorded runs of #773, #1081 and #1100 gives 21 alerts in three and a half months, one per real change.
- **Lighthouse.** Four runs, 48 samples, all four routes at 1.00. Floor 0.82 to 0.95; the 7 s wait scores 0.91.
- **Lane ports** reserved before boot; the holder is printed when a boot fails.
- **Pinned binaries and the secret scan.** The git range matched the action's commit set on seven merged PRs.
- **CSV loop tests** wait for an event.
- **`e2e-seeded` not split:** 16.1 to 15.7 min on the median of 55 green runs.

## Red proofs (PROOF-01)

Each fault was planted in the file, seen red, restored from a byte copy and compared.

| Fault | Red |
|---|---|
| an owed alert is forgotten | a green night with an owed alert keeps the issue open until the alert is out |
| unmeasured reads as gone | a night that could not measure says nothing is gone |
| the row id is kept | an hourly failure is one defect, although every tick has its own row id |
| the prober or the nightly closes with an owed alert | a clean run delivers an owed alert before it closes the incident |
| no separate issue | an alert that was not delivered (503) opens one separate issue |
| undelivered recorded as alerted | an alert that was not delivered (503, 401, network) |
| a standing finding alerts again | the same advisory the next night neither alerts nor comments |
| a standing set comments again | a new defect during a standing one alerts for itself alone |
| a green night does not close | a green night closes the issue |
| one failed reading holds the whole arm, or nothing | one failed reading holds its own subject only |
| a timed-out arm holds nothing | an arm that never got in (mt5-probe-timeout) |
| detail lines read as defects | defectLines reads only table rows |
| no port reservation, or no holder printed | on a hosted runner: the reservation precedes the start |
| checksum not enforced | refuses a tampered archive before extracting it |
| scan result swallowed | secret-scan self-test: a planted key inside the range is found: exit 0, expected 2 |
| repo config not used | the allowlist of .gitleaks.toml is honoured: exit 2, expected 0 |
| coverage check gone | a range git cannot resolve is red: exit 0, expected 1 |
| unknown read accepted | a read it does not know fails at once and turns the check red |
| validation on the loop | both keeps_the_loop_responsive tests |
| the route answers 200 when not delivered | test_an_event_sentry_did_not_take_is_not_a_200_and_can_be_sent_again |

## Left open

- `sql-mutation` can be cancelled at its 20-minute ceiling on a slow runner with nothing wrong. The mutation step of a full run took 8 to 17 minutes and more for 1,399 arms. The ceiling may not be raised, so it needs its own phase.
- The deploy workflows, the drift check, the migration policy, the restore and the prober still install the CLI through `supabase/setup-cli`.
