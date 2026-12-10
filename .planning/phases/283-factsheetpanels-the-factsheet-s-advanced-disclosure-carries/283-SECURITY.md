---
phase: "283"
slug: "factsheetpanels-the-factsheet-s-advanced-disclosure-carries"
status: verified
# threats_open = count of OPEN threats at or above workflow.security_block_on severity (the blocking gate)
threats_open: 0
asvs_level: 1
created: "2026-12-10"
---

# Phase 283 — Security

> Per-phase security contract: threat register, accepted risks, and audit trail.

---

## Trust Boundaries

| Boundary | Description | Data Crossing |
|----------|-------------|---------------|
| Database to builder | `strategy_analytics.trade_metrics` and `strategy_analytics_series` (exposure, turnover) read by the service-role builder behind the visibility predicate | Untrusted JSONB, parsed through allowlists |
| Cached payload to viewer | The cached factsheet payload is shared; `withViewerAum` decides per request what a viewer sees | AUM-class figures (dollar trade stats, USD exposure) |
| Benchmark closes to metrics | Stored BTC closes with possible missing days feed the overlay and the joint metrics | Return series (data integrity) |

---

## Threat Register

Built from the `<threat_model>` blocks of plans 283-01 to 283-10 (register authored at plan time) and verified by gsd-security-auditor on 2026-12-10 at the phase head.

| Threat ID | Category | Component | Severity | Disposition | Mitigation | Status |
|-----------|----------|-----------|----------|-------------|------------|--------|
| T-283-01 | Tampering (data integrity) | `align.ts` day one | medium | mitigate | `!sevenDay \|\| isOneDayMove(...)` at day one | closed |
| T-283-02 | Tampering (data integrity) | `align.ts` overlay | low | mitigate | bridged value kept in `returns`, only `oneDay` flagged | closed |
| T-283-03 | Information disclosure | `trade-stats.ts` | high | mitigate | allowlist parser; per-trade P&L and notionals never enter the payload | closed (page layer; see Known limit KL-283-01) |
| T-283-04 | Information disclosure | Trades panel dollar group | high | mitigate | `dollars === "gated"` renders only the gate line | closed (page layer; KL-283-01) |
| T-283-05 | Tampering | `trade-stats.ts` | medium | mitigate | finite filter, counts >= 0, win rate in [0,1] | closed |
| T-283-06 | Elevation / disclosure | builder embed | medium | mitigate | read inside the existing visibility predicate; no new route or RPC | closed (KL-283-01 for the pre-existing RPC) |
| T-283-07 | Denial / integrity | panel series read | medium | mitigate | never throws; `read_failed`; degraded payload never cached | closed |
| T-283-08 | Denial | `panel-series.ts` | low | mitigate | 10,000-point cap | closed |
| T-283-09 | Disclosure | panel series read scope | medium | mitigate | builder-only, service role, not the share page | closed (KL-283-01) |
| T-283-10 | Disclosure (cache bleed) | cached callback | medium | mitigate | no viewer input in the cached callback; strip after cache | closed |
| T-283-11 | Information disclosure | `withViewerAum` | high | mitigate | strips both payloads on every mount; fail-closed `canViewAum`; independent of stored AUM (review CR-01) | closed (page layer; KL-283-01) |
| T-283-12 | Tampering (cache) | `withViewerAum` | high | mitigate | spreads only, cached object never mutated | closed |
| T-283-13 | Tampering (data integrity) | rolling correlation | medium | mitigate | paired days only, per-window floor, null stays null | closed |
| T-283-14 | Tampering (UI) | chart configs | low | mitigate | `ROLLING_CORR_CONFIG` outside `CHART_CONFIGS` | closed |
| T-283-15 | Tampering (data integrity) | greeks selector | medium | mitigate | one shared module for rail, strip and panel | closed |
| T-283-16 | Information disclosure | exposure figure | high | mitigate | gated block renders only the gate line | closed (page layer; KL-283-01) |
| T-283-17 | Repudiation / integrity | exposure read failure | medium | mitigate | `read_failed` renders the error line before any absence line | closed |
| T-283-18 | Tampering | greeks table | medium | mitigate | table reads the shared selector | closed |
| T-283-19 | Tampering (XSS) | panel strings | low | accept | no `dangerouslySetInnerHTML`; React escaping | closed (accepted, AR-283-01) |
| T-283-20 | Information disclosure | Trade mix | medium | mitigate | counts only, no per-bucket notional | closed (page layer; KL-283-01) |
| T-283-21 | Tampering | Trade mix shares | low | mitigate | finite non-negative counts only | closed |
| T-283-22 | Tampering (data integrity) | benchmark own statistics | medium | mitigate | one-day returns for seven-day comparators | closed |
| T-283-23 | Tampering (data integrity) | EoY figures | medium | mitigate | `yearlyFromCumulative` on the close level | closed |
| T-283-24 | Tampering (data integrity) | correlation draw rule | medium | mitigate | W+1 paired-day rule, named short-history line | closed |
| T-283-SC | Supply chain | dependencies | high | accept | no package added (package.json and lockfile unchanged) | closed (accepted, AR-283-02) |

*Status: open · closed · open — below high threshold (non-blocking)*

### Known limit KL-283-01 (routed, not a register row)

The AUM-class figures (dollar trade stats, USD exposure and turnover series) are withheld at the page, not at the database. A pre-existing database grant path, found in review round 1 (WR-03) and outside this phase's diff, still lets the public role read the stored values for a published strategy. T-283-03, 04, 06, 09, 11, 16 and 20 are therefore mitigated at the page layer only and must not be read as closed against a direct database read. At the 2026-12-10 PROD reading no strategy stores trade metrics and only three stale exposure series exist, so the exposed data is near empty today; it becomes live when Phase 286 WRITERS restores the writers. Routed to the coordinator on 2026-12-10 for a migration phase (migration-reviewer and rls-policy-auditor), recommended before or within 286. The request shapes are deliberately not recorded in this public file.

---

## Accepted Risks Log

| Risk ID | Threat Ref | Rationale | Accepted By | Date |
|---------|------------|-----------|-------------|------|
| AR-283-01 | T-283-19 | Panel text is rendered through React with no raw HTML sink; the plan disposition was accept | plan register (orchestrator-recorded) | 2026-12-10 |
| AR-283-02 | T-283-SC | No dependency was added or upgraded by this phase | plan register (orchestrator-recorded) | 2026-12-10 |

*Accepted risks do not resurface in future audit runs.*

---

## Security Audit Trail

| Audit Date | Threats Total | Closed | Open | Run By |
|------------|---------------|--------|------|--------|
| 2026-12-10 | 25 | 25 | 0 | gsd-security-auditor (Sonnet), page-layer scope with KL-283-01 routed |

---

## Sign-Off

- [x] All threats have a disposition (mitigate / accept / transfer)
- [x] Accepted risks documented in Accepted Risks Log
- [x] `threats_open: 0` confirmed
- [x] `status: verified` set in frontmatter

**Approval:** verified 2026-12-10
