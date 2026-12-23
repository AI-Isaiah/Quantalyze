---
phase: 312-uikit
plan: 03
status: complete
completed: 2026-12-23
---

# 312-03: navigation

## What was built
- `activeNavHref`: the tab first, then the longest path. An "Operations" group holds the seven admin pages that had no entry.

## How it was checked
- `nav-active.test.tsx` reads the pages from disk. Two neuters (tab rule, longest path) went red.

## Left open
None.
