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

## PROOF-01 log
Each line: the file edited, the edit, the test run, the result. Every file was copied first, put back with `cp`, and `git status` was clean afterwards. The untouched tree passes the same files (303 and 498 tests).

| Gate | Neuter | Test file | Red |
|---|---|---|---|
| shortcuts off | `useKeyboardShortcuts.ts`: selector broken | useKeyboardShortcuts.test | 1 of 1 |
| request dialog stays | `RequestIntroButton.tsx`: `busy` false | RequestIntroButton.test | 1 of 25 |
| error announced | `FormError.tsx`: role removed | kit.test, RequestIntroButton.test | 2 of 36 |
