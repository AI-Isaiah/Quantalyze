---
phase: 305-accesslock-nobody-can-read-or-change-another-user-s-data-thr
plan: 03
subsystem: database-access
requires: []
provides:
  - "dependency versions without the published advisories"
requirements-completed: []
completed: 2026-12-23
status: complete
---

# Phase 305 Plan 03: PR-3, dependency upgrades

Shipped as v0.133.162.50 (#1592).

## What is live
anyio, pillow, vite and es-toolkit are at versions without the published advisories. rpyc is unchanged. No migration.

## Checked
`npm audit --omit=dev --audit-level=high` exits 0. Code review clean.
