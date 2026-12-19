---
phase: "268"
slug: "allocbook-an-allocator-s-book-is-composed-from-honest-inputs"
status: secured
# threats_open = count of OPEN threats at or above workflow.security_block_on severity (the blocking gate)
threats_open: 0
asvs_level: 1
created: "2026-12-09"
---

# Phase 268 — Security

> Per-phase security contract: threat register, accepted risks, and audit trail.

---

## Trust Boundaries

| Boundary | Description | Data Crossing |
|----------|-------------|---------------|
| Browser to server read | `getAllocationSeries` reads `allocator_holdings` under the user Supabase client, owner RLS and an explicit allocator gate | the owner's holdings history (amounts) |
| Stored `key_inputs` rows to the compose job | worker-written, untrusted JSONB read by `run_derive_allocator_equity_job` | flows, levels, native fields |
| Worker to logs | counts-only warnings for the new degradations | counts and exception class/message only |

---

## Threat Register

| Threat ID | Category | Component | Severity | Disposition | Mitigation | Status |
|-----------|----------|-----------|----------|-------------|------------|--------|
| T-268-01 | Information disclosure | `src/lib/portfolio-exposure.ts` | medium | mitigate | user client only, `.eq("allocator_id", userId)`, admin client mocked to throw in tests | closed |
| T-268-02 | Repudiation | allocation series, chart bands, widget | medium | mitigate | closed gap kind `withheld_okx_cash_open_profit`, cutoff constant, named band title, empty-state copy and caption | closed |
| T-268-03 | Tampering | stored `allocator_holdings` rows | medium | mitigate | no write path added; rows kept as stored (founder ruling "Withhold") | closed |
| T-268-04 | Information disclosure | DEBT-08 warning and count | low | mitigate | counts-only warning and payload count, caplog test | closed |
| T-268-05 | Repudiation | empty-but-present writer basis | medium | mitigate | `empty_basis_keys`, all-empty stitched trigger, `writer_basis_empty` flag | closed |
| T-268-06 | Tampering | partly-empty stitched account refusal | medium | mitigate | basis still registered; blocking `writer_basis_mismatch` kept and pinned per member | closed |
| T-268-07 | Denial of service | holdings writer without 42P10 fallback | medium | mitigate | five-column target; index present on PROD (CONTEXT, 2026-12-07) and in the baseline; down header orders writer rollback first | closed |
| T-268-08 | Tampering | applied migration 20261011120000 | medium | mitigate | empty diff on the applied file; only the down/ header changed | closed |
| T-268-09 | Tampering | departed BTC key across a hole | medium | mitigate | departed branch reads native inputs and splits like a counted key | closed |
| T-268-10 | Denial of service | stitch-source refusal on a frozen row | medium | accept | bounded to joined sources and holes inside owned days (CR-01); exit named in counts-only warnings | closed |
| T-268-11 | Information disclosure | malformed native-field messages | low | mitigate | reader messages name the field only; tests assert stored values and ids absent | closed |
| T-268-12 | Repudiation | an unreviewed reader presenting a past level | medium | mitigate | `holdings-history-reader-census.test.ts` with exact counts, floors and planted-tree self-tests | closed |
| T-268-13 | Information disclosure | runbook note | low | mitigate | counts, dates and cutoff only | closed |
| T-268-14 | Repudiation | ledger says closed work is open | low | mitigate | four TODOS blocks deleted; runbook CORRECTED note | closed |
| T-268-SC | Tampering | package installs | high | accept | no package, lockfile or requirements change in the phase | closed |

*Status: open · closed · open — below high threshold (non-blocking)*

---

## Accepted Risks Log

| Risk ID | Threat Ref | Rationale | Accepted By | Date |
|---------|------------|-----------|-------------|------|
| AR-268-01 | T-268-10 | Refusal is the locked DEBT-09 decision; after CR-01 it fires only for a joined source whose hole falls inside the days it owns, or whose native field cannot be read; it clears when that key derives a clean row or leaves the account (268-04-SUMMARY, 268-REVIEW round 2 fixes) | plan 268-04 (CONTEXT decision) | 2026-12-07 |
| AR-268-02 | T-268-SC | No dependency was added or changed in this phase | plans 268-01..06 | 2026-12-07 |

---

## Security Audit Trail

| Audit Date | Threats Total | Closed | Open | Run By |
|------------|---------------|--------|------|--------|
| 2026-12-09 | 15 | 15 | 0 | gsd-security-auditor (ASVS L1, block_on high), verdict SECURED |

Informational, not gating: the pre-existing departed "no usable anchor" warning still interpolates the allocator id (predates this phase); an `OverflowError` from a corrupt huge integer level falls through to the generic failure path (recorded as LOW/INFO in 268-REVIEW).

---

## Sign-Off

- [x] All threats have a disposition (mitigate / accept / transfer)
- [x] Accepted risks documented in Accepted Risks Log
- [x] `threats_open: 0` confirmed
