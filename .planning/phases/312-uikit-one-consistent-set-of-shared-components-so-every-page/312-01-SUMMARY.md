---
phase: 312-uikit
plan: 01
status: complete
completed: 2026-12-23
---

# 312-01: shared parts, undefined-token lint, one error page

## What was built
- `src/components/ui`: `ButtonLink`, `DataPanel`, `Eyebrow`, `Drawer`, `CloseButton`, `FormError`, `useDialog`; `Modal` (`busy`), `Badge` (`tone`), `Table` header (`numeric`, `sort`), fields tied to their error, `Tooltip` that closes with Esc and can be hovered.
- `src/components/error`: `StatusPage`, `RouteError`; nine boundaries, `global-error` and `not-found` use them. Browse has its own boundary.
- `quantalyze/no-undefined-design-token`, registered in the contract registry.
- DESIGN.md describes the parts.

## How it was checked
- PROOF-01, each neuter restored from a byte backup: reopening a busy drawer and a busy modal, the nested-dialog guard, the backdrop's focus, the Sentry report, chip contrast, the lint oracle, the Browse escape, the tooltip's Esc. All nine went red.
- Two reviewers, then a re-review of the fixes. See 312-REVIEW.md.

## Left open
- `app/factsheet/[id]/error.tsx` keeps its own page until #1608 lands (Phase 313).
