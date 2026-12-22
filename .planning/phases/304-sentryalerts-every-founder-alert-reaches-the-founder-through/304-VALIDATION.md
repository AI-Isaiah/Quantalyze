---
phase: "304"
slug: "sentryalerts-every-founder-alert-reaches-the-founder-through"
# status lifecycle: draft (seeded by plan-phase) → validated (set by validate-phase §6)
status: draft
nyquist_compliant: false
wave_0_complete: false
created: "2026-12-22"
---

# Phase 304 — Validation Strategy

> Per-phase validation contract for feedback sampling during execution.

SC-n is success criterion n of the phase in ROADMAP.md. The phase has no requirement IDs; PROOF-01 applies.

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | vitest (projects `jsdom` and `node`); pytest under `analytics-service/` |
| **Config file** | `vitest.config.ts`, `vitest.node-env.ts`; `analytics-service/pyproject.toml` |
| **Quick run command (TS)** | `lockf -k /tmp/quantalyze-heavy.lock npx vitest run --maxWorkers=2 <touched test files>` |
| **Quick run command (Python)** | `(cd analytics-service && lockf -k /tmp/quantalyze-heavy.lock ../../quantalyze/analytics-service/.venv/bin/python -m pytest <touched test files> -q -p no:cacheprovider)` |
| **Full suite command** | CI on the PR. Full suites are not run locally. |
| **Measured runtime at HEAD** | the seven ops-alert related pytest files: 337 tests in about 23 s |

---

## Sampling Rate

- **After every task commit:** the task's own `<automated>` commands (touched files only)
- **After every plan wave:** the commands of every plan in that wave
- **Before `/gsd-verify-work`:** CI green on the head SHA with the expected check count
- **Max feedback latency:** one task

---

## Per-Task Verification Map

The full command of each task is in its plan; this table names the test files that carry the proof.

| Task ID | Plan | Wave | Requirement | Threat Ref | Secure Behavior | Test Type | Proof | File Exists | Status |
|---------|------|------|-------------|------------|-----------------|-----------|-------|-------------|--------|
| 304-01-01 | 01 | 1 | SC-1, SC-2, SC-3 | T-304-01, T-304-02 | a deletion request reaches the transport with its tag, and the user's address does not | end to end, real SDK | `src/lib/founder-alert.test.ts`, deletion-request `route.test.ts` | no (W0) | pending |
| 304-01-02 | 01 | 1 | SC-1, SC-2, SC-3 | T-304-01, T-304-02, T-304-03 | planted request, user, breadcrumb and free text are absent from the envelope and the row | unit, real SDK | `src/lib/founder-alert.test.ts` | no (W0) | pending |
| 304-01-03 | 01 | 1 | SC-2, SC-6 | T-304-02, T-304-04 | a stored row is validated again before it is sent; a refused error-rate alert is re-sent after the rate has recovered; seven neuters | unit, PROOF-01 | `src/lib/founder-alert.test.ts` | no (W0) | pending |
| 304-02-01 | 02 | 2 | SC-1, SC-2, SC-3, SC-6 | T-304-05, T-304-06, T-304-07 | only the lead's uuid is passed; a refusal is never recorded as delivered; one neuter | unit, PROOF-01 | for-quants-lead `route.test.ts`, `route.gaps.test.ts` | yes | pending |
| 304-02-02 | 02 | 2 | SC-1, SC-3, SC-4, SC-6 | T-304-05, T-304-08 | the alert takes the owned row's id; mail to the manager and the allocator is unchanged; one neuter | unit, PROOF-01 | intro and notify-submission `route.test.ts` | yes | pending |
| 304-03-01 | 03 | 2 | SC-1, SC-3, SC-6 | T-304-09, T-304-10, T-304-11 | a private contribution raises no alert; one neuter | unit, PROOF-01 | finalize-wizard `route.test.ts` | yes | pending |
| 304-03-02 | 03 | 2 | SC-1, SC-3, SC-6 | T-304-09, T-304-10, T-304-11 | the same for CSV | unit, PROOF-01 | csv-finalize `route.test.ts`, `src/__tests__/csv-finalize-after-failloud.test.ts` | yes | pending |
| 304-04-01 | 04 | 2 | SC-1, SC-2, SC-6 | T-304-12, T-304-14, T-304-15 | the sweep runs only after the auth check, and also when the rate is normal; an alert not yet accepted answers 503; two neuters | unit and integration, PROOF-01 | flag-monitor `route.test.ts`, `tests/integration/cron-flag-monitor.test.ts` | yes | pending |
| 304-04-02 | 04 | 2 | SC-1, SC-3, SC-4 | T-304-13 | the alert takes a fixed reason, never the error text; the success mail is unchanged | unit | founder-lp-report `route.test.ts` | yes | pending |
| 304-05-01 | 05 | 1 | SC-2 | T-304-17 | only a 2xx acknowledges an event | unit, real SDK | `analytics-service/tests/test_sentry_ack.py` | no (W0) | pending |
| 304-05-02 | 05 | 1 | SC-1, SC-2, SC-3 | T-304-16, T-304-17, T-304-18, T-304-19 | no credit without confirmation; no breadcrumb rides along; `page` never waits | unit | `analytics-service/tests/test_ops_alert.py` | yes | pending |
| 304-05-03 | 05 | 1 | SC-2, SC-6 | T-304-16, T-304-17 | an unconfirmed recovery keeps its record open; four neuters | unit, PROOF-01, search | `test_mt5_outage_alert.py`, `test_mt5_validation_liveness.py`, `test_prober_cadence_alert.py`, the plan's grep | yes | pending |
| 304-06-01 | 06 | 2 | SC-2, SC-6 | T-304-20, T-304-21 | an undelivered scrub page is sent again and holds the cursor; three neuters | unit, PROOF-01 | `test_mt5_validation_liveness.py` | yes | pending |
| 304-06-02 | 06 | 2 | SC-1 | — | N/A (wording) | search | the plan's grep | n/a | pending |
| 304-07-01 | 07 | 3 | SC-1 | — | the service-key route is gone | unit | `adr-0008.test.ts`, `vercel-cron-limits.test.ts`, `strategies-published-sole-writer-guard.test.ts` | yes | pending |
| 304-07-02 | 07 | 3 | SC-1, SC-4 | T-304-22 | mail to other people is unchanged | unit | `src/lib/email.test.ts` and eight route test files | yes | pending |
| 304-07-03 | 07 | 3 | SC-1, SC-5 | T-304-23, T-304-24 | no removed name is left; the ledger entries are gone | search | the plan's two greps | n/a | pending |

*Status: pending, green, red, flaky*

---

## Wave 0 Requirements

Each is written first inside the task that needs it, so there is no separate Wave 0 plan.

- [ ] `src/lib/founder-alert.test.ts` with the real-SDK harness, and its entry in `vitest.node-env.ts` (304-01-01)
- [ ] `analytics-service/tests/test_sentry_ack.py` (304-05-01)

---

## Manual-Only Verifications

| Behavior | Requirement | Why Manual | Test Instructions |
|----------|-------------|------------|-------------------|
| The Sentry rule "Founder alert (304)" exists | SC-5 | this phase may not change Sentry; the main session creates the rule | before the merge, because an accepted alert is marked `sent` and never sent again: 304-07-SUMMARY.md, hand-over list |
| A founder alert arrives at the founder | SC-1 | needs the deployed app, the rule and a mailbox | one marked test lead through `/for-quants` after the deploy: the mail, the issue title, and `notify_succeeded_at` on the lead |
| An ops alert still arrives and is confirmed | SC-2 | needs the Railway deploy | re-send the ops drill (`source=drill`): the mail of the existing rule, and no log line that says "not delivered" |

---

## Validation Sign-Off

- [ ] All tasks have `<automated>` verify or Wave 0 dependencies
- [ ] Sampling continuity: no 3 consecutive tasks without automated verify
- [ ] Wave 0 covers all MISSING references
- [ ] No watch-mode flags
- [ ] Feedback latency is one task
- [ ] `nyquist_compliant: true` set in frontmatter

**Approval:** pending
