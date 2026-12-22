---
phase: "304"
slug: "sentryalerts-every-founder-alert-reaches-the-founder-through"
status: verified
# threats_open = count of OPEN threats at or above the block_on severity (high)
threats_open: 0
asvs_level: 1
created: "2026-12-22"
audited_sha: 4fe84abe2cf51c48d2d93f343e3a406ab3addfa8
---

# Phase 304 — Security

> Per-phase security contract: threat register, accepted risks, and audit trail.

---

## Trust Boundaries

| Boundary | Description | Data Crossing |
|----------|-------------|---------------|
| public form -> founder alert | an anonymous visitor submits a lead or contact message | the stored row's uuid only reaches Sentry |
| signed-in user -> founder alert | deletion request, strategy submission, introduction request | row or strategy uuid |
| Vercel cron -> flag-monitor and LP report | bearer `CRON_SECRET` | numbers, a timestamp, a fixed reason token |
| stored rows -> Sentry | the 15-minute sweep re-sends queued rows | validated fields from `notification_dispatches` |
| analytics service -> Sentry | ops pages (outage and recovered) | scrubbed detail, closed-set tags |

---

## Threat Register

Evidence lines are at `4fe84abe2`. `FA` = `src/lib/founder-alert.ts`, `OA` =
`analytics-service/services/ops_alert.py`.

| Threat ID | Category | Component | Severity | Disposition | Mitigation (evidence) | Status |
|-----------|----------|-----------|----------|-------------|-----------------------|--------|
| T-304-01 | Information disclosure | `sendFounderAlert` event | high | mitigate | closed union with uuid, number, datetime and enum fields only, unknown keys stripped (FA:11, :14); both scopes new (FA:181-182); no global-scope setter in `src`; `founder-alert.test.ts:452`, `:505` | closed |
| T-304-02 | Repudiation | send confirmation | high | mitigate | only a 2xx answered for this event id counts (FA:204); otherwise an error line and the row stays `queued` (FA:309); marked only in production (FA:245) | closed |
| T-304-03 | Information disclosure | `notification_dispatches.metadata` | medium | mitigate | stores the validated fields or the kind alone (FA:339); no migration in the branch; baseline RLS has an admin SELECT policy and a service-role policy | closed |
| T-304-04 | Tampering | stored row read by the sweep | low | mitigate | metadata is validated again by the same schema (FA:366); see observation O-5 | closed |
| T-304-05 | Information disclosure | lead, contact, introduction alerts | high | mitigate | row uuid only (`for-quants-lead/route.ts`, `intro/route.ts:332`); exact-argument tests | closed |
| T-304-06 | Denial of service | public lead form floods new issues | medium | accept | see Accepted Risks R-304-01 | closed |
| T-304-07 | Repudiation | refused lead alert recorded as delivered | medium | mitigate | the route writes no `notify_succeeded_at`; a refusal writes a fixed `notify_error` (`for-quants-lead/route.ts:24`, `:667`); the sweep re-sends a stored row | closed |
| T-304-08 | Spoofing | `notify-submission` for a foreign strategy | low | mitigate | ownership read kept, alert uses the returned id (`notify-submission/route.ts:74`, `:84`) | closed |
| T-304-09 | Information disclosure | `strategy_submitted`, fan-out rejection capture | medium | mitigate | strategy uuid only (`finalize-wizard/route.ts:2048`, `csv-finalize/route.ts:2782`); manager name removed from the capture | closed |
| T-304-10 | Information disclosure | private contribution announced | medium | mitigate | `pending_review` condition on all three paths (`finalize-wizard/route.ts:2046`, called at `:2086` and `:2720`; `csv-finalize/route.ts:2780`); tests for each. `notify-submission` carries it too (`route.ts:83`, `route.test.ts:152`) | closed |
| T-304-11 | Repudiation | submission nobody hears about | medium | mitigate | scheduled right after the promoting write (`finalize-wizard/route.ts:2086`, `:2720`; `csv-finalize/route.ts:2780`); `csv-finalize/route.test.ts:455` | closed |
| T-304-12 | Elevation of privilege | sweep with service role | medium | mitigate | `safeCompare` on `CRON_SECRET` (`flag-monitor/route.ts:586`) runs before the sweep (`:592`); `route.test.ts:912` | closed |
| T-304-13 | Information disclosure | LP failure text | medium | mitigate | one of six fixed reasons (`founder-lp-report/route.ts:110`, `:485`); planted-message test `route.test.ts:396` | closed |
| T-304-14 | Repudiation | refused alert reported as sent or forgotten | high | mitigate | 503 `alert_not_accepted` on both branches (`flag-monitor/route.ts:575`, `:658`, `:662`); stored row re-sent (`founder-alert.test.ts:745`) | closed |
| T-304-15 | Denial of service | sweep starving the monitor | low | mitigate | 5 rows a run, one attempt each, stop at first refusal (FA:100, :360, :377) | closed |
| T-304-16 | Information disclosure | ops-event breadcrumbs | medium | mitigate | isolation scope with breadcrumbs cleared (OA:431-432); `test_ops_alert.py:986` | closed |
| T-304-17 | Repudiation | dropped event credited as delivered | high | mitigate | per-event 2xx record (`sentry_ack.py:34-38`), transport wired (`sentry_init.py:433`); no event id or no confirmation settles as not delivered (OA:453, :474-475) | closed |
| T-304-18 | Information disclosure | service key in an outgoing request | low | mitigate | OA holds no HTTP client, bearer header or service-key read (searched at HEAD, no hit) | closed |
| T-304-19 | Denial of service | alert blocking its caller | medium | mitigate | confirmation is a held task bounded at 10 s (OA:144, :474-475) | closed |
| T-304-20 | Information disclosure | client login left on validation terminal unreported | medium | mitigate | an undelivered outage page holds the scrub cursor and is paged again (`mt5_validation_liveness.py`, `_send_scrub_page`); tests from `test_mt5_validation_liveness.py:1095` | closed |
| T-304-21 | Denial of service | one undeliverable page holds the cursor | low | accept | see Accepted Risks R-304-02 | closed |
| T-304-22 | Denial of service | mail to others broken by the shared `send` edit | medium | mitigate | the 11 listed test files pass; the only `send` edit removes the skip option; `email.test.ts` changes are deletions and two re-pointed cases | closed |
| T-304-23 | Repudiation | alerts sent, no rule notifies anyone | high | transfer | `304-07-SUMMARY.md:71` hands the rule to the main session, to be created before the merge, plus the delivery test after deploy. **The rule's existence was not verified by this audit.** | closed |
| T-304-24 | Information disclosure | ids or credentials in new runbook text | low | mitigate | runbook diff holds tag names, kinds and one parameterless query only | closed |
| T-304-SC (01) | Tampering | npm/pip installs | high | accept | R-304-03 | closed |
| T-304-SC (02) | Tampering | npm/pip installs | high | accept | R-304-03 | closed |
| T-304-SC (03) | Tampering | npm/pip installs | high | accept | R-304-03 | closed |
| T-304-SC (04) | Tampering | npm/pip installs | high | accept | R-304-03 | closed |
| T-304-SC (05) | Tampering | npm/pip installs | high | accept | R-304-03 | closed |
| T-304-SC (06) | Tampering | npm/pip installs | high | accept | R-304-03 | closed |
| T-304-SC (07) | Tampering | npm/pip installs | high | accept | R-304-03 | closed |

*Status: open · closed · open — below high threshold (non-blocking)*
*Disposition: mitigate (implementation required) · accept (documented risk) · transfer (third party)*

---

## Accepted Risks Log

| Risk ID | Threat Ref | Rationale | Accepted By | Date |
|---------|------------|-----------|-------------|------|
| R-304-01 | T-304-06 | The per-IP limiter (10 a minute, `ratelimit.ts:117`, plus a cap for callers with no IP) and the per-day unique index on request-a-call leads stay. Contact messages are bounded by the limiter only, as their email was. Residual the plan does not name: each lead is now one or two Sentry error events, so a flood from many addresses spends the Sentry error quota that error monitoring and the ops pages share. | 304-02-PLAN | 2026-12-22 |
| R-304-02 | T-304-21 | Every tick logs the undelivered page at ERROR, and holding the cursor keeps the later rows instead of dropping them. | 304-06-PLAN | 2026-12-22 |
| R-304-03 | T-304-SC | The phase installs nothing. Checked: the branch changes no `package.json`, lock file, `requirements*` or `pyproject.toml`. | all seven plans | 2026-12-22 |

---

## Observations (not in the register, not counted in threats_open)

Unregistered flags from the SUMMARY files: none (no summary has a Threat Flags section).

| # | Introduced | Observation |
|---|------------|-------------|
| O-1 | this phase, revised at `4fe84abe2` | Repeated alerts by a signed-in owner. `notify-submission` now alerts only for an own strategy in `pending_review` (`route.ts:83`), keyed on strategy and UTC hour (FA:157): one strategy opens at most one issue an hour, and moving it between draft and `pending_review` opens no more. Its mail rate is no higher than the email it replaced, which went out on every call in any status. Still possible: (a) every call adds one Sentry event and one `notification_dispatches` row, 5 a minute (`ratelimit.ts:97`); (b) an owner of many strategies gets one issue, so one mail under the planned rule, per strategy and hour, up to 300 an hour through this route. By the baseline schema an owner can insert `pending_review` rows directly (policy `strategies_insert`; the status guard blocks only `published`; no per-user cap found); (c) `finalize-wizard` (5 a minute) and `csv-finalize` (20 a minute) have their own buckets, and CSV submissions raised no founder mail before this phase. There is no hourly or daily cap per account. Assessment: acceptable at ASVS level 1, since it needs an account, is rate limited per account, is attributable and carries a uuid only. Not in the register, not counted, and nobody has accepted it as a risk. |
| O-2 | before this phase | On a failed lead insert, `for-quants-lead/route.ts:600-601` sends the visitor's email address and the raw database error to Sentry. |
| O-3 | before this phase | `flag-monitor/route.ts:454` and `:525` put the raw PostgREST message into a Sentry event. |
| O-4 | before this phase | OA's isolation scope clears breadcrumbs only, not request data of a request being served. The one HTTP route found that reaches `page` is `/api/prober-cadence-alert`, behind the service-key check (`main.py:619`); its body carries no personal data and `x-service-key` is on the redaction list (`sentry_init.py:87`). |
| O-5 | this phase | The sweep takes the fingerprint key from the row's `subject` without validating it. Only the service role can write the row. |

---

## Unauthenticated triggers

Only `POST /api/for-quants-lead` (both flows) raises an alert without a sign-in.
It has an origin check, the limiters above, an 8 KB body cap and a honeypot.
The other TypeScript callers require a session or `CRON_SECRET`. The removed
`/api/cron/ops-alert` route has no remaining caller.

---

## Security Audit Trail

| Audit Date | Threats Total | Closed | Open | Run By |
|------------|---------------|--------|------|--------|
| 2026-12-22 | 31 | 31 | 0 | gsd-security-auditor |
| 2026-12-22 | 31 | 31 | 0 | gsd-security-auditor (delta `149560252..4fe84abe2`) |

- Depth: ASVS level 1, block on high.
- HEAD moved during the audit from `4818580c8` to `149560252` (`FA` and its test,
  plus planning files). `founder-alert.test.ts` was re-run at `149560252` on a
  clean tree: 45 passed.
- At `4818580c8`: 17 named vitest files, 662 passed and 2 failed. The two failures
  were another agent's neuter of the production guard in the shared worktree
  (recorded in `304-01-SUMMARY.md`); the file passed once restored. The other 16
  files passed. Two more vitest files: 205 passed. Five pytest files: 266 passed.
- The neuters recorded in the summaries were not repeated by this audit.
- No real Sentry event was sent and no source file was edited.
- Delta re-check at `4fe84abe2` (`FA`, `notify-submission/route.ts`, their tests and planning
  files): the two changed test files, 56 passed on a clean tree. The other runs were not
  repeated; their sources did not change.

---

## Sign-Off

- [x] All threats have a disposition (mitigate / accept / transfer)
- [x] Accepted risks documented in Accepted Risks Log
- [x] `threats_open: 0` confirmed
- [x] `status: verified` set in frontmatter

**Approval:** verified 2026-12-22. T-304-23 is still an action for the main
session before the merge.
