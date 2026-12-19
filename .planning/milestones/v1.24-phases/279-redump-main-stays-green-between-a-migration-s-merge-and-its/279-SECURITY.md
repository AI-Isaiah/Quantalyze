---
phase: "279"
slug: "redump-main-stays-green-between-a-migration-s-merge-and-its-baseline-re-dump"
status: verified
# threats_open = count of OPEN threats at or above workflow.security_block_on severity (the blocking gate)
threats_open: 0
asvs_level: 1
created: "2026-12-09"
---

# Phase 279 — Security

> Per-phase security contract: threat register, accepted risks, and audit trail.

---

## Trust Boundaries

| Boundary | Description | Data Crossing |
|----------|-------------|---------------|
| Re-dump write job → `main` | `redump-push` holds a `contents: write` token and pushes one bot commit | the push credential (env of the push child only) |
| Committed tree → CI gate verdict | the content-drift gate reads `baseline.sql`, the marker and `supabase/schema/functions/*.sql` and decides green or red | function names, hashes, migration basenames (public repo, no body text) |
| Predecessor CI state → SQL mutation scope | `sql-gate-subset.mjs` reads a predecessor's check runs to choose a subset or FULL | check-run conclusions |

---

## Threat Register

| Threat ID | Category | Component | Severity | Disposition | Mitigation | Status |
|-----------|----------|-----------|----------|-------------|------------|--------|
| T-279-01 | Tampering | carried-migrations marker basename list | medium | accept | Sha binding in `judgeCarriedMarker`; WR-03 requires the source migration file to exist; bounded by lane replay and review of `supabase/schema/**`; named in the gate header | closed |
| T-279-02 | Tampering | `-- source migration:` headers | low | mitigate | `dump-sql-functions.ts --check` in `sql-function-snapshot.yml`; `buildChainSql` fails closed on headerless, multi-definition and ambiguous sources | closed |
| T-279-03 | Tampering | awaiting verdict turning real drift green | high | mitigate | Classification only in the not-allowlisted branch of `checkContentDrift`, only DRIFT/SNAPSHOT_MISSING with a known, uncarried, on-disk source; arms AWAITING-C/D/E/I/J/L, WR-03, E2E-FILES | closed |
| T-279-04 | Denial of Service | marker absent, unreadable or bound to another dump | medium | mitigate | `judgeCarriedMarker` defects → one MEASURE_FAIL, rows stay findings, exit 1 | closed |
| T-279-05 | Information Disclosure | awaiting lines, MEASURE_FAIL reasons, fixtures | medium | mitigate | Names, counts, statuses, basenames and hashes only; arm AWAITING-L asserts no body text | closed |
| T-279-06 | Elevation of Privilege | push token in `composeAndPush` | high | mitigate | Own-HEAD check uses `git rev-parse HEAD` and anonymous `fetchMainTip`; `takePushToken` and `PUSH_ARGV` unchanged; wiring test passes | closed |
| T-279-07 | Repudiation | pushed verdict in the job log | medium | mitigate | `pushed=true` after a non-zero exit only on exact sha equality with own HEAD; not-a-race refusal unchanged | closed |
| T-279-08 | Tampering | marker-only staged set | medium | mitigate | `judgeStagedSet(staged, STAGED_PATHS_MARKER_ONLY)`; staged `baseline.sql` is `staged-extra` | closed |
| T-279-09 | Denial of Service | skip token in composed text | medium | mitigate | `judgeSkipTokens` over the marker-only message, entry and section before commit | closed |
| T-279-10 | Information Disclosure | self-test fixtures and composed text | low | mitigate | Synthetic basenames and sha prefixes only | closed |
| T-279-11 | Tampering | `judgeDriftLine` reading a gate that stopped printing its verdict | medium | mitigate | Exactly one findings line and one awaiting-redump line required, else MEASURE_FAIL; contract arm judges the real `report()` | closed |
| T-279-12 | Tampering | awaiting rows hiding real drift at compose | high | mitigate | `findings N > 0` refuses whatever the awaiting count (d2 arm, neuter N19) | closed |
| T-279-13 | Information Disclosure | compose awaiting log line | low | mitigate | Prints a count only | closed |
| T-279-SC | Tampering | package installs | low | mitigate | No dependency change; node built-ins and sibling scripts only; shared `node_modules` symlink, never `npm ci` | closed |

*Status: open · closed · open — below high threshold (non-blocking)*
*Severity: critical > high > medium > low — only open threats at or above workflow.security_block_on count toward threats_open*
*Disposition: mitigate (implementation required) · accept (documented risk) · transfer (third-party)*

---

## Accepted Risks Log

| Risk ID | Threat Ref | Rationale | Accepted By | Date |
|---------|------------|-----------|-------------|------|
| AR-279-01 | T-279-01 | A hand edit removing a basename from the marker keeps the sha binding and could make a carried migration's drift read awaiting. Since WR-03, only when that migration file exists. Bounded by the local-stack lane replaying an already-carried migration (it fails) and by review of `supabase/schema/**`. Named in the gate header, not claimed closed. | Phase 279 plan (orchestrator) | 2026-12-09 |

*Accepted risks do not resurface in future audit runs.*

---

## Security Audit Trail

| Audit Date | Threats Total | Closed | Open | Run By |
|------------|---------------|--------|------|--------|
| 2026-12-09 | 14 | 14 | 0 | gsd-security-auditor (ASVS L1, block on high) |

---

## Sign-Off

- [x] All threats have a disposition (mitigate / accept / transfer)
- [x] Accepted risks documented in Accepted Risks Log
- [x] `threats_open: 0` confirmed
- [x] `status: verified` set in frontmatter

**Approval:** verified 2026-12-09
