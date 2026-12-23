---
phase: "308"
slug: "truepanels-every-panel-on-a-factsheet-covers-the-record-it-c"
status: verified
# threats_open = count of OPEN threats at or above workflow.security_block_on severity (the blocking gate)
threats_open: 0
asvs_level: 1
created: "2026-12-23"
---

# Phase 308 — Security

Audited by gsd-security-auditor on the unmerged branches: #1584 `fc7ac950`, #1605 `ee9c8531`, #1588 `7745ad66`, #1597 `1e5ada64`, #1587 `591852a9`. The plans carry no threat model, so the register was built from the code (retroactive STRIDE). Read only: no tests and no database.

## Trust Boundaries

| Boundary | Description | Data Crossing |
|----------|-------------|---------------|
| Yahoo Finance to committed files | a developer runs the refresh script | public daily closes |
| Venue to worker to `trades` | the nightly job stores fills | a manager's own fills, order ids |
| Database to public factsheet | correlations, trade panel | aggregates, day counts, dates |
| Migration to PROD | two data migrations, no human stop after the merge | 2,563 trades rows, 64 return rows |

## Threat Register

| Threat ID | Category | Component | Severity | Disposition | Mitigation | Status |
|-----------|----------|-----------|----------|-------------|------------|--------|
| T-308-01 | Tampering | A changed Yahoo answer rewrites stored price history | medium | mitigate | `refresh-factsheet-prices.mjs` `extend`: append-only, refuses on any overlap difference | closed |
| T-308-03 | Tampering | Script argument or path injection | low | mitigate | `main`: `Object.hasOwn(SYMBOLS, name)`, fixed host over HTTPS | closed |
| T-308-04 | Denial of service | Alert flood from the 15-minute cron | low | mitigate | `founder-alert.ts` `alertKey`: once a month per file state | closed |
| T-308-05 | Information disclosure | Alert content | low | mitigate | `founder-alert.ts` `ALERT`: a file name from a fixed list and a date | closed |
| T-308-06 | Spoofing | Unauthenticated trigger of the alert | medium | mitigate | `flag-monitor/route.ts` `handle`: CRON_SECRET first | closed |
| T-308-07 | Information disclosure | A correlation shown on a handful of days | medium | mitigate | `build-payload.ts` `pairedCorr` with `MIN_PAIRED_OBSERVATIONS` | closed |
| T-308-09 | Spoofing | Nightly fills written to the wrong strategy or tenant | high | mitigate | `job_worker.py` `_load_strategy_and_key`: the key's owner must be the strategy's owner | closed |
| T-308-10 | Tampering | Fills of the wrong venue | medium | mitigate | venue filter in `load_strategy_fill_high_water`, `_compute_trade_panels`, `reconstruct_positions` | closed |
| T-308-11 | Tampering | Duplicate fills | medium | mitigate | upsert on the unique index `trades_dedup_fill` | closed |
| T-308-12 | Tampering | Storing past a hole or with an unknown contract size | medium | mitigate | `_store_fills_since_last` refuses; re-read bound respected | closed |
| T-308-13 | Denial of service | A nightly failure changes published status | high | mitigate | `sync_strategy_analytics_status`: `reconcile_strategy` is a side kind | closed |
| T-308-14 | Denial of service | Runaway venue read | low | mitigate | read budgets, 5-minute handler limit, circuit breaker | closed |
| T-308-15 | Information disclosure | Venue text or keys in new log lines | medium | mitigate | only strategy id, flag names and a time are logged | closed |
| T-308-18 | Tampering | The funding migration deletes real trades or uncopied rows | high | mitigate | one statement; deletes only ids the copy returned | closed |
| T-308-19 | Repudiation | No way back for the funding rows | medium | mitigate | rollback restores every column; exec test compares them | closed |
| T-308-22 | Information disclosure | Cross-tenant read of the copy | high | mitigate | `funding_fees_read` is owner-only, RLS on | closed |
| T-308-24 | Tampering | The twin copy writes wrong returns | high | mitigate | two md5 guards over exact dates and bytes; all rows or none | closed |
| T-308-25 | Repudiation | The twin copy writes nothing and still counts as applied | medium | mitigate | dry-run and post-apply query in #1588; the post-apply query must be run | closed |
| T-308-26 | Tampering | The twin rollback removes the target's own rows | low | mitigate | deletes only rows byte-equal to the twin's; measured on PROD: 0 of the 24 days both had are equal | closed |
| T-308-27 | Tampering | Malformed stored flags | medium | mitigate | `readTinyBaseDays`, `parseMarksStart`, `_read_navmtm_flags`, `readInstant` | closed |
| T-308-20 | Information disclosure | An erased user's order ids survive in `funding_fees.raw_data.stored_as_fill` | medium | transfer | PR #1602 (`20261224050000`) clears the column; until it is applied no erasure may be approved, and nothing in the approve route enforces that | open — below high threshold (non-blocking) |
| T-308-08 | Information disclosure | The exact time of the first and last fill is in the public payload; the page prints only a day | low | mitigate | not built: cut both to a day in `trade-stats.ts` `readInstant` | open — below high threshold (non-blocking) |
| T-308-17 | Information disclosure | A nightly job already running when a user is erased writes fills afterwards | low | mitigate | not built: belongs in `sanitize_user` (Phase 305); `sync_trades` has the same race today | open — below high threshold (non-blocking) |
| T-308-02 | Tampering | A wrong newly appended price | low | accept | R-308-1 | open — below high threshold (non-blocking) |
| T-308-16 | Information disclosure | Raw database error text in `compute_jobs.last_error`, shown on the admin page | low | accept | R-308-2 | open — below high threshold (non-blocking) |
| T-308-21 | Information disclosure | The funding rollback run after an erasure | low | accept | R-308-3 | open — below high threshold (non-blocking) |
| T-308-23 | Tampering | The old worker stores funding rows between the PROD apply and the deploy | low | accept | R-308-4 | open — below high threshold (non-blocking) |
| T-308-28 | Information disclosure | Strategy id prefixes and a shared account named in the public repo | low | accept | R-308-5 | open — below high threshold (non-blocking) |

*Status: open · closed · open — below high threshold (non-blocking)*

## Accepted Risks Log

Proposed by the phase agent. None is accepted yet; all are low and do not block.

| Risk ID | Threat Ref | Rationale | Accepted By | Date |
|---------|------------|-----------|-------------|------|
| R-308-1 | T-308-02 | public prices from the source used since the first file; the largest new daily moves are plausible (ETH 17.5%, GLD 4.2%, IEF 1.2%, S&P 4.7%) | proposed | - |
| R-308-2 | T-308-16 | existing behaviour of every job; admin only; #1602 clears it on erasure | proposed | - |
| R-308-3 | T-308-21 | the rollback header forbids it, and nothing is left to restore after #1602 | proposed | - |
| R-308-4 | T-308-23 | recount after the deploy and run the statement again, written in #1605 and the CHANGELOG | proposed | - |
| R-308-5 | T-308-28 | 8-character prefixes only, as in earlier records | proposed | - |

## Conditions

1. #1602 follows #1605 soon, with no erasure approved in between.
2. After #1605 applies and Railway deploys, its recount is run.
3. After #1588 applies, its query reads `missing_days` 0.

## Security Audit Trail

| Audit Date | Threats Total | Closed | Open | Run By |
|------------|---------------|--------|------|--------|
| 2026-12-23 | 28 | 20 | 8 (none blocking) | gsd-security-auditor; T-308-26 closed by the phase agent on a PROD measurement |

## Sign-Off

- [x] All threats have a disposition (mitigate / accept / transfer)
- [ ] Accepted risks confirmed (5 proposed)
- [x] `threats_open: 0` confirmed
- [x] `status: verified` set in frontmatter

**Approval:** verified 2026-12-23, accepted risks to be confirmed
