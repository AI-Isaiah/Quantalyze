---
phase: 312-uikit
status: secured
threats_open: 0
---

# Phase 312: security

Presentation only: no route, query, policy, migration, secret or dependency changes.

| Threat | Answer |
|---|---|
| An error page shows internals | `RouteError` prints the digest only; the message goes to `captureToSentry`, which scrubs it |
| A new admin link shows a page to someone without the role | the Operations group sits in the `isAdmin` branch; each page keeps its own guard |
| A shortcut writes from behind a dialog | the hook ignores keys while a dialog is open |
