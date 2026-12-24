---
phase: "305"
slug: "accesslock-nobody-can-read-or-change-another-user-s-data-thr"
status: open
# threats_open = count of OPEN threats at or above the block_on severity (high)
threats_open: 1
asvs_level: 1
created: "2026-12-24"
audited_sha: 649571f9fa920516ac807e7afd561c0fd1a99ec3
---

# Phase 305 — Security

The plans have no threat model, so the auditor built this register from the implementation and then checked each control in the latest definition of its object. Five open points are listed here; the one HIGH waits for plan 04, and the phase does not close without it. Two low points, one open and one accepted, are recorded outside this file until their fix is live, and the totals below count them.

## Closed (disposition: mitigate)

| Threat ID | Category | Component | Severity | Mitigation and evidence |
|---|---|---|---|---|
| T-305-01 | Information disclosure | Daily position snapshots | High | 20261223010000: owner-only policy, nothing for `anon`; arms PS-ANON, PS-OTHER, PS-OWNER |
| T-305-02 | Elevation of privilege | Four server-only functions | High | 20261223010000: EXECUTE for the service role only; arms FN-* |
| T-305-03 | Elevation of privilege | Functions added later | Medium | 20261223010000: no default grant to client roles; arms DEFAULT-FN, CENSUS-ANON, CENSUS-AUTH |
| T-305-04 | Tampering | Changing an intro request | High | 20261223010000: no client UPDATE; arm CR-UPDATE |
| T-305-05 | Tampering, spoofing | Creating an intro request | Medium | 20261224056600: no client INSERT; arms CR-INSERT, POL-GONE |
| T-305-06 | Spoofing, elevation | `src/app/api/intro/route.ts` | High | origin, session, approval, role, attestation, rate limit and availability checks; requester from the session; route tests |
| T-305-07 | Tampering, replay | `src/app/api/intro-response/route.ts` | Medium | owner check, two fixed columns, pending only, rate limit |
| T-305-08 | Information disclosure | Columns of an intro request | Medium | 20261224056900 and 20261224057100: the seven columns the app uses; arm CR-COLUMNS and the source census |
| T-305-09 | Information disclosure | Profiles | High | 20261223030000: own row, or the requester of an introduction; arms PR-* |
| T-305-10 | Tampering | Reference to a strategy in a portfolio or outcome | Medium | 20261223030000: one guard on both tables; arms REF-*. See T-305-30 |
| T-305-11 | Information disclosure | Stored credential copy | High | 20261223040000: cleared when the key link goes, no reader, no writer; arms KD-CREDS-*. See T-305-29 |
| T-305-12 | Tampering | Reviewed strategy columns | High | 20261224056010: allow-list trigger; arms LOCK-*, KEEP-* |
| T-305-13 | Tampering | Member keys of a composite | Medium | 20261224056010: read-only for client roles; arm MEMBERS |
| T-305-14 | Elevation of privilege | Accounts waiting for approval | Medium | 20261224056020: triggers on strategies and shares; arms APPROVE-* |
| T-305-15 | Denial of service, tampering | Client upload to storage | Medium | 20261224056030: no client write policy; arm STORAGE-WRITE |
| T-305-16 | Tampering | Review decision on content that changed | High | 20261224056040 and the review route: version and figures compared; arms VERSION-*, INPUTS-CHANGED |
| T-305-17 | Elevation of privilege | Publishing a strategy | High | review route: origin, admin, rate limit; the table refuses a direct publish |
| T-305-18 | Spoofing | Upload label | Medium | 20261224056800: table trigger for every writer; arms 6 and 7 of the trust signal gate |
| T-305-19 | Spoofing, tampering | Sync without a key, or on an upload | Medium | `analytics-service/routers/process_key.py`: owner check first, two refusals; tests |
| T-305-20 | Information disclosure | Internal strategy and analytics columns | Medium | 20261224056700; arms COLS-STRATEGY, COLS-ANALYTICS, COLS-SERVER |
| T-305-21 | Tampering | Organisation invites | Medium | 20261224056700: UPDATE policy and grant removed; arm INVITE-UPDATE |
| T-305-22 | Information disclosure | Old verification requests | High | 20261224056700: public policy and unused grants removed; arm LEGACY-REQUESTS |
| T-305-23 | Information disclosure | Shared exchange account note | Medium | computed after the admin check; names only |
| T-305-24 | Elevation, denial of service | Founder introduction function | Medium | 20261223050000: service role only; arms ACL-*, INTRO-* |
| T-305-25 | Supply chain | Dependencies | High | pinned versions; nightly `npm audit` gate |
| T-305-26 | Repudiation | Intro and review decisions | Low | audit entries in all three routes |

## Open

| Threat ID | Category | Component | Severity | Waits for |
|---|---|---|---|---|
| T-305-27 | Information disclosure (retention) | Erasure: sign-in identity and export files | High | plan 04 (#1602) |
| T-305-28 | Information disclosure (retention) | Erasure: personal text | Medium | plan 04 (#1602) |
| T-305-29 | Information disclosure (retention) | Erasure: a credential copy whose strategy has no key | Low | plan 04 (#1602). PROD held none on 2026-12-24 |
| T-305-30 | Tampering | Final rule for a strategy reference | Medium | plan 04 (#1602) |
| T-305-31 | Information disclosure | Fields of a person's own data export | Medium | a founder decision |

## Accepted risks

| Threat ID | Component | Reason |
|---|---|---|
| T-305-34 | `get_shared_scenario` stays callable by signed-in users | Needs the hash of a secret token; the function checks revocation and ownership |
| T-305-35 | `phase19_soak_status` answers visitors | Aggregate only |
| T-305-37 | PostgreSQL's own EXECUTE default stays | D-09. The census arms catch an unlisted function |
| T-305-38 | Seven archived uploads without a label; the rule does not fire when a row moves to another strategy | None has figures from a file, and no code moves a row |
| T-305-39 | rpyc stays at 5.3.1 | D-06. The gateway speaks 5.x only |

## Audit trail

| Date | Threats | Closed | Open | Accepted | Run by |
|---|---|---|---|---|---|
| 2026-12-24 | 39 | 26 | 7 (1 high) | 6 | gsd-security-auditor at `649571f9f` |
| 2026-12-24 | 38 | 26 | 6 (1 high) | 6 | T-305-32 (columns of an intro request) closed by 20261224057100 and merged into T-305-08. Listed here: 26 closed, 5 open, 5 accepted; outside this file: 1 open, 1 accepted, both low |

- Depth: ASVS level 1, block on high. The audit read code and the committed dump. It ran no gate and had no database access.
