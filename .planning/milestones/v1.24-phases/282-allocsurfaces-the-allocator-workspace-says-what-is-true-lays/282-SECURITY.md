---
phase: "282"
slug: "allocsurfaces-the-allocator-workspace-says-what-is-true-lays"
status: verified
# threats_open = count of OPEN threats at or above workflow.security_block_on severity (the blocking gate)
threats_open: 0
asvs_level: 1
created: "2026-12-14"
---

# Phase 282 — Security

> Per-phase security contract: threat register, accepted risks, and audit trail.

---

## Trust Boundaries

| Boundary | Description | Data Crossing |
|----------|-------------|---------------|
| Role -> navigation | The nav builders decide which entries a session's role sees | Route names only; the allocator-only "Add allocation" link |
| Browser URL -> add flow | `/allocations?add=` reaches the existing add-allocation flow | An untrusted query value, validated by the existing flow (uuid, allocator-gated list) |
| Developer host -> local-stack lane | e2e seeds and the production build read lane credentials | The CLI's public demo keys and a loopback URL; never TEST or PROD |

---

## Threat Register

| Threat ID | Category | Component | Severity | Disposition | Mitigation | Status |
|-----------|----------|-----------|----------|-------------|------------|--------|
| T-282-01 | Information disclosure | `buildNavSections` / `buildPrimaryMobileNav` | medium | mitigate | Entry emitted only inside `showsAllocatorWorkspace` (`Sidebar.tsx` allocator branches, the mobile filler at the UPKP-01 comment); manager, bare-admin and no-role arms pin its absence in `Sidebar.test.tsx` / `MobileNav.test.tsx` | closed |
| T-282-02 | Denial of service (keyboard trap) | `MobileSidebarDrawer` | medium | mitigate | `onNavigate={onClose}` in `MobileSidebarDrawer.tsx`; DashboardChrome drawer-close arms | closed |
| T-282-03 | Tampering | `?add=` from the nav | low | accept | Empty value opens step 1 with no deep link; other values validated by the existing flow; nothing written without a press | closed |
| T-282-04 | Tampering (presented figure) | `KpiStrip` blank slate | medium | mitigate | `blankSlateActive` forces "—", no tone, no delta pill (`KpiStrip.tsx`); `KpiStrip.blank-slate.test.tsx` with neuters | closed |
| T-282-05 | Tampering (presented document) | composer factsheet slot and BTC toggle | medium | mitigate | `isBlankSlate ?` renders `EmptyStateCard`, toggle and illustrative note gated (`ScenarioComposer.tsx`, WR-01 fix); COPY-01 arms | closed |
| T-282-06 | Tampering (account-state claim) | `StrategyRowsTable` empty arms | medium | mitigate | `HoldingsTabPanel.tsx` forwards the shared server `hasConnectedKeys`; no second derivation; connect-key predicate matrix test | closed |
| T-282-07 | Tampering (presented count) | `CsvValidationEnvelope` | low | mitigate | `n === 1 ? "row" : "rows"`, no count for pseudo-rows | closed |
| T-282-08 | Tampering / Information disclosure | lane env and seed writes (282-05) | high | mitigate | `run.sh --assert-local-handoff` before export; env file outside the repo, mode 600, deleted at teardown; teardown asserted 0 containers | closed |
| T-282-09 | Denial of service (unreachable control) | `ScenarioFooter` / `MobileNav` geometry | medium | mitigate | N-FOOT, COPY-03 (incl. V320 WR-02 arms) and target-size specs; 91 passed on a production build at 46234ad10 | closed |
| T-282-10 | Denial of service (keyboard trap) | drawer behind the add flow, real page | medium | mitigate | UPKP-01 drawer arm (focus stays in the flow); neuter C RED | closed |
| T-282-11 | Tampering (write without a press) | add flow opened from the nav | medium | mitigate | No arm submits; empty `add` pre-selects nothing (ROUTE-06) | closed |
| T-282-12 | Tampering / Information disclosure | lane env and seed writes (282-06) | high | mitigate | As T-282-08 | closed |
| T-282-13 | Tampering (loss of user work) | Scenario draft across the nav's tab change | medium | mitigate | OQ-1 arm asserts the draft survives; neuter B RED | closed |
| T-282-14 | Information disclosure (another user's draft) | wizard-resume OWN-SEED invariant | low | mitigate | Resumed draft id compared with the spec's own seeded id (`e2e/wizard-resume.spec.ts`, assertion unchanged) | closed |
| T-282-15 | Tampering / Information disclosure | lane env and seed writes (282-07, and the review-gate run) | high | mitigate | As T-282-08; the review-gate run's env file was mode 600 in the session scratchpad and deleted by `run.sh down`, which asserted 0 surviving containers | closed |
| T-282-SC | Tampering | npm installs | high | accept | No package added or upgraded: `git diff 82a553459 HEAD -- package.json package-lock.json` is empty | closed |

*Status: open · closed · open — below high threshold (non-blocking)*

---

## Accepted Risks Log

| Risk ID | Threat Ref | Rationale | Accepted By | Date |
|---------|------------|-----------|-------------|------|
| AR-282-01 | T-282-03 | The nav sends an empty `add`; the flow validates every other value and writes nothing without a press | plan 282-01 threat model | 2026-12-14 |
| AR-282-02 | T-282-SC | No dependency change in the phase | plan threat models | 2026-12-14 |

---

## Security Audit Trail

| Audit Date | Threats Total | Closed | Open | Run By |
|------------|---------------|--------|------|--------|
| 2026-12-14 | 16 | 16 | 0 | phase agent, L1 grep depth (ASVS 1, register authored at plan time: short-circuit) |

---

## Sign-Off

- [x] All threats have a disposition (mitigate / accept / transfer)
- [x] Accepted risks documented in Accepted Risks Log
- [x] `threats_open: 0` confirmed
- [x] `status: verified` set in frontmatter

**Approval:** verified 2026-12-14
