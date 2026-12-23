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

## PROOF-01 log
Each line: the file edited, the edit, the test run, the result. Every file was copied first, put back with `cp`, and `git status` was clean afterwards. The untouched tree passes the same files (303 and 498 tests).

| Gate | Neuter | Test file | Red |
|---|---|---|---|
| tab wins | `Sidebar.tsx`: tab rule removed | nav-active, MobileNav | 1 of 41 |
| longest path wins | `Sidebar.tsx`: order reversed | nav-active | 1 of 15 |
