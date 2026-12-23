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

## PROOF-01 log
Each line: the file edited, the edit, the test run, the result. Every file was copied first, put back with `cp`, and `git status` was clean afterwards. The untouched tree passes the same files (303 and 498 tests).

| Gate | Neuter | Test file | Red |
|---|---|---|---|
| busy drawer reopens | `Drawer.tsx`: `busy && open` to `false` | Drawer.test | 1 of 8 |
| busy modal reopens | `Modal.tsx`: same | Drawer.test, StrategiesSection.disconnect | 1 of 26 |
| nested dialog | `Drawer.tsx`: target check removed | Drawer.test | 1 of 8 |
| backdrop keeps focus | `Drawer.tsx`: `preventDefault` removed | Drawer.test | 1 of 8 |
| every boundary reports | `RouteError.tsx`: no capture | error-boundaries-retry, RouteError | 11 of 17 |
| chip contrast | `tone.ts`: negative tint 4 to 20 | badge-contrast | 1 of 4 |
| undefined colour | lint rule: oracle never says "nothing" | no-undefined-design-token | 4 of 13 |
| Browse leaves Browse | `browse/error.tsx`: escape to `/browse` | role-home-call-sites | 1 of 13 |
| tooltip Esc | `Tooltip.tsx`: other key | Tooltip.test | 1 of 17 |
