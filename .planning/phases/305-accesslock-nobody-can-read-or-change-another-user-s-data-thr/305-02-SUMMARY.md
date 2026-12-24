---
phase: 305-accesslock-nobody-can-read-or-change-another-user-s-data-thr
plan: 02
subsystem: database-access
requires: []
provides:
  - "gate test_profiles_and_strategy_references.sql"
  - "STRATEGY_OWNER_COLUMNS beside a narrower STRATEGY_PUBLIC_COLUMNS"
requirements-completed: []
completed: 2026-12-23
status: complete
---

# Phase 305 Plan 02: PR-2, profiles, strategy references and credential copies

Shipped as v0.133.162.47 (#1596).

## What is live
- A profile is read by its owner, and by a manager who received that person's intro request. Visitors read none.
- A signed-in user references a strategy only if it is published, their own, or one they were introduced to. Existing rows stay.
- The stored credential copy is cleared when its strategy stops using the key, no service writes a new one, and no client role reads it.
- Public strategy reads select only the columns a public page uses.

## Deviation
The `sanitize_user` change moved to plan 04 by coordinator decision, so this PR needed no exception.

## Checked
Gate `test_profiles_and_strategy_references.sql` and new arms in `test_key_lifecycle_tombstone.sql`. Migrations `20261223030000` and `20261223040000` applied on PROD.
