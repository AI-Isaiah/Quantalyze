---
phase: 311-rolewalk
status: clean
reviewed: 2026-12-23
rounds: 3
---

# Phase 311: review

Reviewers: gsd-code-reviewer and silent-failure-hunter, MEDIUM and above. No HIGH in any round. Every MEDIUM was fixed; none is routed.

| Plan | Code review | Silent failures | Re-review of the fixes |
|---|---|---|---|
| 01 scenario figures | 3 MEDIUM, fixed | 4 MEDIUM, fixed | 4 MEDIUM, fixed in round 3 |
| 02 walk problems | 4 MEDIUM, fixed | none; the four fixes confirmed | none |
| 03 mail promises | none | 4 MEDIUM, fixed | 2 MEDIUM, fixed in round 3 |

Details and RED/GREEN evidence are in each plan's SUMMARY.

**Late review of round 3 and of plan 04 (2026-12-23):** #1604 3 MEDIUM, #1606 none, #1616 7 MEDIUM; none HIGH, all fixed. Details in `311-01-SUMMARY.md` and `311-04-SUMMARY.md`.

## LOW, recorded only

- Shared scenario page: the id of an unpublished strategy is still in the serialized props of the correlation chart. It opens nothing on any route.
- Wizard: a user who resumes a composite draft and jumps to Review sees "Traditional" until the details step is saved. Submitting is refused until then and stores the right class.
- **Two admins acting on each other in the same instant (UX-22 review, 2026-12-23).** Two admins who revoke each other, or approve each other's account deletion, at the same moment could both succeed. `admin_role_mutate` locks per target and `sanitize_user` has no last-admin check. One admin alone cannot do it: self-revoke and approving one's own deletion are refused.
