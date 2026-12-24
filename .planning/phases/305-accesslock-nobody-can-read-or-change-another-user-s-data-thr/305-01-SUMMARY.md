---
phase: 305-accesslock-nobody-can-read-or-change-another-user-s-data-thr
plan: 01
subsystem: database-access
requires: []
provides:
  - "gate test_direct_database_access.sql with the list of client-callable definer functions"
requirements-completed: []
completed: 2026-12-23
status: complete
---

# Phase 305 Plan 01: PR-1, direct access to rows and functions

Shipped as v0.133.162.42 (#1586).

## What is live
- Daily position snapshots go to the strategy's owner only; visitors hold no grant on them.
- Four server-only functions are callable by the service role only.
- A new function created by the migration role is not granted to a client role by default. PostgreSQL's own grant to everyone stays (D-09), and so do the defaults of the platform role, which this project does not control. The gate's list of client-callable functions covers both.
- No client role updates an intro request.

## Checked
Gate `test_direct_database_access.sql`, each arm red under its twin. Migration `20261223010000` applied on PROD.
