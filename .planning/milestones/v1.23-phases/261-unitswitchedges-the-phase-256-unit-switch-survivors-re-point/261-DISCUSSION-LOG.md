# Phase 261: UNITSWITCHEDGES - Discussion Log

> **Audit trail only.** Do not use as input to planning, research, or execution agents.
> Decisions are captured in CONTEXT.md — this log preserves the alternatives considered.

**Date:** 2026-12-01
**Phase:** 261-unitswitchedges
**Areas discussed:** R3-02 record binding, R3-07 keys with no mark before the coin

---

## R3-02: what the stored record binds to

| Option | Description | Selected |
|--------|-------------|----------|
| A | HMAC-SHA256 of (scope + OKX uid) under an existing server secret, stored as `account_binding` beside `key_binding`; either matches; both rewritten every derive; no migration | ✓ |
| B | Plain salted SHA-256 of the uid (brute-forceable from an anon-readable column) | |
| C | On a key-digest mismatch, match the owner's same-uid keys' digests (fails when the old key is deleted first) | |

**User's choice:** A (coordinator's call, a technical choice inside the ROADMAP decision).
**Notes:** Known limit recorded: a secret rotation together with a re-point before the next derive un-binds the record.

---

## R3-07: a key with no mark before the coin

| Option | Description | Selected |
|--------|-------------|----------|
| A | Name it: DQ warning `mixed_days_unvalued`, complete_with_warnings, factsheet copy; key mode names the withheld days | |
| B | Estimate from holdings: value the held coin's daily move on the mixed days from `allocator_holdings` and fold it into the USD run | ✓ |
| C | Both: estimate where every mixed day has a holdings row, name it otherwise | |

**User's choice:** "Estimate from holdings" (founder, in chat, relayed by the coordinator).

### Follow-up Q2a: a mixed day with no holdings row

| Option | Description | Selected |
|--------|-------------|----------|
| A | All or nothing per run: any missing row means no estimate for that run, mixed days withheld by name, DQ warning `mixed_days_unvalued` | ✓ |
| B | Missing day's move read as zero | |
| C | Withhold only the missing day, estimate around a zero | |

**User's choice:** A (coordinator, house rule: never invent data).

### Follow-up Q2b: name the estimated days to viewers

| Option | Description | Selected |
|--------|-------------|----------|
| Yes | Additive `estimated_days` list and one factsheet line | ✓ |
| No | Estimate documented in code only | |

**User's choice:** Yes (coordinator).

---

## Decided autonomously

[auto] [R3-04] — Q: "What happens when the first mark falls on a mixed day and the run is not estimated" → Selected: "That mark day is withheld too (<= first_mark), so apply_marks rule 4 pins it with no row" (reversible technical — decided autonomously: one comparison in the builder)
[auto] [R3-05] — Q: "How does the early run place a flow rule 10 moves into the first mark" → Selected: "By placed_flow_instants, the same rule as apply_marks" (reversible technical — decided autonomously: local to the early run)
[auto] [SF3-01] — Q: "Where does mixed_from_day come from once the coin bills age out" → Selected: "Persisted in the record; the earlier of census and stored" (reversible technical — decided autonomously: additive JSON field)
[auto] [SC-2] — Q: "How is the founder's account pinned" → Selected: "A byte-equal regression arm on the measured shape" (reversible technical — decided autonomously: test-only)
[auto] [PROOF-01] — Q: "Gate shape" → Selected: "RED on 256 code or a neutered copy, byte-backup restore, GREEN, recorded verbatim" (reversible technical — decided autonomously: test-only)

## Claude's Discretion

- Internal names, test placement, plan split.

## Deferred Ideas

- Reading marks across the keys of one account after a re-point (known limit).
