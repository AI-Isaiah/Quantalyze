---
phase: 261
slug: unitswitchedges
status: verified
threats_open: 0
asvs_level: 1
created: 2026-12-01
---

# Phase 261 — Security

> Per-phase security contract: threat register, accepted risks, and audit trail.

## Trust Boundaries

| Boundary | Description | Data Crossing |
|----------|-------------|---------------|
| worker → `strategy_analytics.unit_segments` (anon-readable for published strategies) | the stored two-unit record | keyed HMAC binding digests, ISO days, native returns; never a uid, key id or secret |
| poller → `allocator_holdings` → estimate | holdings snapshots feed the R3-07 estimate | spot values; gap and late rows count as missing, never as zero |

## Threat Register

25 threats (T-261-01 to T-261-25, plus the T-261-SC rows) across plans 01-07: 24 mitigate, 4 accept, all CLOSED. Audited by gsd-security-auditor on 2026-12-01 (verdict SECURED, `threats_open: 0`). Key mitigations, with evidence:
- T-261-08/12 (identity leak): `_account_binding` is HMAC-SHA256 under `INTERNAL_API_TOKEN` with prefix `unit_segments.account_binding.v1` and the scope in the message; the two new warnings carry `reason=unit_segments_unbound` and the mode only; `TestTheAccountBindingNeverLeaksTheUidAndTheWarningNamesNoId` and the caplog arm under the production redacting factory.
- T-261-11 (timing): `_binding_matches` uses `hmac.compare_digest`.
- T-261-14/17/18 (invented data): all-or-nothing estimate, no borrowed close, price-gap / late (06:00Z) / unparseable rows are missing days; covered by the R3-07, price-gap, late-snapshot and other-coin test classes.
- T-261-01/25 (founder figures): `tests/test_unit_switch_founder_pin.py`, captured on pre-phase code, RED under N1 and N-SC2.

## Accepted Risks Log

| Risk ID | Threat Ref | Rationale | Accepted By | Date |
|---------|------------|-----------|-------------|------|
| AR-261-01 | T-261-13 | A secret rotation together with a re-point before the next derive un-binds a record; each alone does not (one derive re-binds). | coordinator (CONTEXT R3-02 option A) | 2026-12-01 |
| AR-261-02 | T-261-SC | No dependency, lockfile or package change in the phase. | plan-time | 2026-12-01 |

## Security Audit Trail

| Audit Date | Threats Total | Closed | Open | Run By |
|------------|---------------|--------|------|--------|
| 2026-12-01 | 25 | 25 | 0 | gsd-security-auditor |

## Sign-Off

- [x] All threats have a disposition (mitigate / accept / transfer)
- [x] Accepted risks documented in Accepted Risks Log
- [x] `threats_open: 0` confirmed
- [x] `status: verified` set in frontmatter

**Approval:** verified 2026-12-01
