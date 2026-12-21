---
phase: "290"
slug: "fxrates-the-ecb-euro-fixing-is-stored-every-day-by-its-own-j"
status: secured
threats_open: 0
asvs_level: 1
register_authored_at_plan_time: true
created: "2026-12-20"
---

# Phase 290 — Security

> Per-phase security contract: threat register, accepted risks, and audit trail. Audit by gsd-security-auditor (ASVS L1, block_on high), 2026-12-20, at the post-review-round-3 head of `phase-290-fxrates`.

---

## Trust Boundaries

| Boundary | Description | Data Crossing |
|----------|-------------|---------------|
| ECB Data Portal / Frankfurter → analytics service | Third-party HTTP answers parsed into fixings | Public reference rates (untrusted input) |
| Vercel Cron → `/api/cron/refresh-fx` | `CRON_SECRET` Bearer, `safeCompare` | Trigger only |
| Next.js seam → `POST /api/fx-refresh` | `X-Service-Key` middleware on `/api` | Trigger and a dates/counts response |
| Analytics service → `benchmark_prices` | service_role writes, RLS service-role-only writes | EUR rows (public market data) |
| Operator → `scripts/backfill_eur_fixings.py` | Manual run after deploy | Full EUR history |

---

## Threat Register

| Threat ID | Category | Component | Severity | Disposition | Mitigation | Status |
|-----------|----------|-----------|----------|-------------|------------|--------|
| T-290-01 | Tampering | ECB/Frankfurter parsers, writer | high | mitigate | Header-name parse, series KEY gate, base/quote gate, Decimal finite in 0.5..2.5, whole-payload refusal outside [start−4d, today], Decimal read-back | closed |
| T-290-02 | Spoofing | `POST /api/fx-refresh` | high | mitigate | `verify_service_key` middleware (compare_digest); real-app 401 test | closed |
| T-290-03 | Information disclosure | route logs, error details | medium | mitigate | Arm names, type names, dates and counts only; Sentry `_redact_before_send` | closed |
| T-290-04 | Repudiation (integrity) | refresh verdict | high | mitigate | No default rate; write + paged read-back; unusable stored row refused; yesterday must have a rate | closed |
| T-290-05 | Denial of service | slow ECB host | medium | mitigate | 55 s / 10 s per-source bounds, 85 s service deadline, 500 never 503 | closed |
| T-290-06 | Tampering | `rate_for_day`, `read_eur_rates` | high | mitigate | Newest fixing at or before the day, ≤ 4 days, never a later one | closed |
| T-290-07 | Repudiation | missing day shown as a rate | high | mitigate | `None` / `FX_RATE_MISSING`, no 1.0 default | closed |
| T-290-08 | Information disclosure / integrity | failed read shown as "no fixings" | high | mitigate | `FxFixingsReadError` on every failure; corrupt row raises naming its date | closed |
| T-290-09 | Tampering | orientation inversion | high | mitigate | Stored as published; KEY and base/quote gates refuse the inverse pair | closed |
| T-290-10 | Spoofing | `/api/cron/refresh-fx` | high | mitigate | `CRON_SECRET` + `safeCompare` first, 401; three 401 arms tested | closed |
| T-290-11 | Denial of service | replay of a leaked secret | medium | mitigate | `adminActionLimiter` fixed id `fx-refresh:cron`; service key behind it | closed |
| T-290-12 | Information disclosure | console / Sentry on failure | medium | mitigate | `scrubSeamError`, `captureToSentry`, static 502 body | closed |
| T-290-13 | Repudiation | FX failure hidden or reported as BTC | high | mitigate | Own route, tag `cron.refresh-fx`, seam key `fx-refresh`, code `FX_REFRESH_FAILED`; BTC route untouched | closed |
| T-290-14 | Denial of service | failed FX feed opening the shared breaker | medium | mitigate | 500 never 503; `dependencies: []`; margin pinned | closed |
| T-290-15 | Tampering | stored history (backfill) | high | mitigate | Strict fetchers; conflict refusal before write; all-rows Decimal compare; stray-row check | closed |
| T-290-16 | Tampering | empty observation stored as 0 | high | mitigate | Empty `OBS_VALUE` → absent; backfill exits 1 on a stored row for an ECB-empty day; Frankfurter-only window NOT PROVEN | closed |
| T-290-17 | Information disclosure | script output pasted into tracked notes | medium | mitigate | Dates/counts only, pinned by test | closed |
| T-290-18 | Elevation of privilege / integrity | an agent writing PROD | high | mitigate | Operator-only entrypoint; `--dry-run` writes and fetches nothing; PROD run handed to the main session | closed |
| T-290-SC | Tampering (supply chain) | installs | high | mitigate | No dependency change (`package.json`, `package-lock.json`, `requirements.txt` diffs empty) | closed |

*Status: open · closed · open — below high threshold (non-blocking)*

---

## Accepted Risks Log

No accepted risks.

Recorded trade-off (not a risk acceptance): T-290-01/T-290-15 were planned as insert-only writes. Review rounds 1–2 changed the EUR write rule (290-CONTEXT CORRECTED notes): only an ECB answer overwrites a stored row, and `_trace_ecb_overwrite` logs and sends a Sentry warning (dates and counts only) when a stored value changes; Frankfurter stays insert-only, so a fallback night cannot replace a stored ECB value and a disagreement is a named 500. The ECB is the authoritative source; an overwritten value still passes every parser gate and the read-back.

---

## Security Audit Trail

| Audit Date | Threats Total | Closed | Open | Run By |
|------------|---------------|--------|------|--------|
| 2026-12-20 | 19 distinct (26 rows incl. T-290-SC per plan) | 19 | 0 | gsd-security-auditor (Sonnet), phase 290 orchestrator |

Earlier: a security review MEDIUM (Frankfurter dates and rates accepted unfiltered) was fixed in plan 290-01 as an orchestrator deviation (window + plausibility guards, PROOF-01 in 290-01-SUMMARY).

---

## Sign-Off

- [x] All threats have a disposition (mitigate / accept / transfer)
- [x] Accepted risks documented in Accepted Risks Log
- [x] `threats_open: 0` confirmed
