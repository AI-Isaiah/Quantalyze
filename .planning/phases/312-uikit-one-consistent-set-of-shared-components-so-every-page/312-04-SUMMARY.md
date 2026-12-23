---
phase: 312-uikit
plan: 04
status: complete
completed: 2026-12-23
---

# 312-04: side panels and form errors

## What was built
- Six hand-made panels are `Drawer`. `FormError` on five forms and the admin panels.
- Two request dialogs stay open until the request is answered. Match-queue shortcuts are off while a dialog is open.

## How it was checked
- Neuters on the shortcut guard, the busy dialog and the alert role went red.
- `src/test-setup.ts` supplies the two dialog methods jsdom lacks.

## Left open
- The sign-in forms' error lines belong to Phase 314.
