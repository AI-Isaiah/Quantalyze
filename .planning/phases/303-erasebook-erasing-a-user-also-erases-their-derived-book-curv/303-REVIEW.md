---
phase: 303-erasebook
reviewed: 2026-12-22
depth: standard
status: clean
findings:
  critical: 0
  high: 0
  medium: 0
  routed: 1
---

# Phase 303 - Review

Reviewed commit of the final SQL: e8cadd3aa. All reviewers read the diff; none wrote to the tree.

| Reviewer | Verdict | At |
|---|---|---|
| migration-reviewer | CLEAN | e8cadd3aa |
| rls-policy-auditor | CLEAN | e8cadd3aa |
| gsd-code-reviewer | CLEAN at MEDIUM+, MR-01 routed; a delta review of the ban marker and the frozen-spine exemption is CLEAN too | 5a528d366 |
| silent-failure-hunter | no MEDIUM+ | 567fb5b8b |

## Fixed

- HR-01 HIGH: two function censuses missed the new trigger function.
- MEDIUM: a late worker write survived the erasure (measured). Trigger added.
- MEDIUM (coordinator): scenarios and their share links survived. Deleted.
- MEDIUM: the trigger dropped a live user named `[deleted]`, and an erased user could rename past it. It reads the ban now.
- MEDIUM: the lock arm accepted a lock too weak to order the two sessions. It reads the lock text too.
- MR-02 MEDIUM: a repeat call left scenarios. It deletes them.
- LOW taken because it removes code: the trigger fires on INSERT only (its UPDATE half could deadlock with an erasure).

## Routed

- MR-01 MEDIUM, older than this phase: `[303-DELETED-NAME-SKIPS-ERASURE]`.

## LOW and INFO, recorded only

- The rollback has no lock_timeout before its two DROP TRIGGER statements.
- The column comment on `allocator_equity_derived.allocator_id` still calls the auth.users cascade the sanitize path.
- Export hook reasons that still name a cascade an erasure never fires: `csv_daily_returns` (strategy rows survive), `csv_daily_returns_per_key` (true through api_keys, not auth.users), `scenario_commit_idempotency`; `allocator_holdings` says PRESERVE but is deleted since 294.
- The worker logs "composed" for a write the trigger dropped.
- An operator who unbans an erased user lifts the fence.
- The frozen-spine exemption covers a path, not its content, so a later edit to the same file would pass.
- KD-ERASED-WRITE-LOCK proves the lock, not that the ban is read after it. The two-session race measured the order.
