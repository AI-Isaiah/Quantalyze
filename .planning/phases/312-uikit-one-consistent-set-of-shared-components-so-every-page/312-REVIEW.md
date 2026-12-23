---
phase: 312-uikit
reviewed: 2026-12-23
depth: deep
reviewers: [gsd-code-reviewer, silent-failure-hunter]
status: fixed
findings:
  critical: 0
  high: 1
  medium: 20
---

# Phase 312: review

Every MEDIUM is fixed in the PR it was found in. LOW and Info are listed here and nowhere else.

## PR-1, shared parts
| Finding | Fix |
|---|---|
| "Your data is unchanged" can be false after a successful save (both reviewers) | sentence removed |
| A second Esc closes a busy dialog, and its failure shows nowhere (both) | the dialog reopens while busy; `Modal` takes `busy` |
| The root error page's way out, Browse, can be the page that failed | Browse has its own boundary |
| The sign-in error page drew a full-width header in a narrow column | no wordmark there |
| A press on the backdrop lost keyboard focus | the press's default is prevented |
| `sr-only` inputs escaped the drawer's scroll box | the body is positioned |

Re-review of the fixes: clean.

## PR-2, colour, navigation, side panels
| Finding | Fix |
|---|---|
| The solid ring vanished on filled buttons | a 2px gap |
| Medium and high insight dots were one colour without full colour vision | medium is hollow |
| Mandate sliders kept a 1.4:1 focus halo | solid ring |
| Shortcuts wrote decisions behind an open panel (older) | off while a dialog is open |
| Two request dialogs could be closed while sending (older) | `busy` |
| A Holdings test pinned the old amber | updated |

## PR-2, dashboard shell and AA follow-up (added after the BEFORE pictures)
| Finding | Fix |
|---|---|
| HIGH: the tone census still pinned the old count for the commit drawer | pin moved |
| Turning a tablet with the menu open left the page inert | the menu closes at the sidebar width |
| The percentile badge fell to 4.46:1 on the factsheet's ground | lighter tint, tested on that ground |

Not ours, passed to Phase 314: the filter bar covers the header on `/browse/<category>`.

## HELD PR, minus sign and held files
| Finding | Fix |
|---|---|
| Three grey chips at 4.34:1 | `text-secondary` |
| The freshness pill below 4.5:1 on the page ground | opaque ground |
| Hyphen and minus side by side where other formatters print | `formatUsd`, `formatEur`, `nativeAmount` and two chart axes print the minus |
| Three test strings changed that are not figures; expectations missed; guards that could no longer fail | corrected |

## LOW, not fixed
- Stale comments in `Term.tsx`, `Tooltip.tsx`, `CustomizeDrawer.test.tsx` and `PreferencesPanel.tsx`.
- A long unbroken strategy name can run under a drawer's close button.
- The lint does not read gradient prefixes, arbitrary hex values, or `var()` inside CSS files.
- With classic scrollbars the page shifts sideways when a dialog opens.
- Admin match-queue cards and the stored recommendation reason keep the hyphen (Phase 315 and the Python writer).
- A hung request keeps a busy drawer locked until the server gives up.
