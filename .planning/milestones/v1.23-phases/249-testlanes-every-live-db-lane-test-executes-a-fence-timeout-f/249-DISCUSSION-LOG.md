# Phase 249: TESTLANES - Discussion Log

> **Audit trail only.** Do not use as input to planning, research, or execution agents.
> Decisions are captured in CONTEXT.md — this log preserves the alternatives considered.

**Date:** 2026-12-01
**Phase:** 249-testlanes
**Areas discussed:** LANE-01 wizard arms (asked of the founder through the main session)

---

## LANE-01 wizard arms

| Option | Description | Selected |
|--------|-------------|----------|
| A. Re-seed as service | Re-point each arm's seed to a service_role create_wizard_strategy call, keep every assertion, add the invariant that an authenticated call is refused with "permission denied for function". No migration. | ✓ |
| B. Retire | Delete the six arms in favour of the SQL gates. Loses live coverage of finalize and the guard trigger. | |
| C. Migration | Grant authenticated EXECUTE back. Listed as a forbidden closure in TODOS; reopens what Migration B closed. | |

**User's choice:** "Re-seed as service (Recommended)"
**Notes:** relayed by the main session on 2026-12-01; record verbatim in CONTEXT and ROADMAP.

---

## Decided autonomously

[auto] [LANE-02] — Q: "What does a sustained fence RPC timeout do?" → Selected: "pytest.fail instead of pytest.skip; rpc stays non-idempotent" (reversible technical — decided autonomously: one test helper)
[auto] [LANE-02] — Q: "Add a read-only RPC allowlist?" → Selected: "only if research finds a read-only, timeout-prone fence RPC" (reversible technical — decided autonomously: test transport only)
[auto] [LANE-03] — Q: "How does the lint gate become cache-independent?" → Selected: "CI lints without the ESLint result cache; a test pins cold and warm agree" (reversible technical — decided autonomously: CI config)
[auto] [LANE-01] — Q: "How does P916 close?" → Selected: "root-cause on the lane first; never weaken; a migration or PROD-visible change goes back to the founder" (reversible technical — decided autonomously: decided at research time)
[auto] [PROOF-01] — Q: "How are gates proven?" → Selected: "neuter, RED with named arm, cp back + cmp, GREEN, verbatim in SUMMARY" (reversible technical — decided autonomously: ROADMAP criterion 5)

## Claude's Discretion

- Plan split and wave layout.

## Deferred Ideas

None.
