---
phase: 310-cistable-a-red-check-means-a-real-problem-and-a-real-problem
status: clean
reviewers: gsd-code-reviewer, silent-failure-hunter
---

# Phase 310: review

## PR-1, round 1 (both reviewers, independently)

| Severity | Finding | Outcome |
|---|---|---|
| HIGH | One cron outage alerted on nearly every hourly run: cron-obs subjects carry a row id that changes every tick (25 alerts over the 60 recorded runs of #773) | fixed: the id is stripped; the replay gives 14, one per change |
| HIGH | An undelivered alert was dropped when its finding cleared. The alert goes through the analytics service, so an outage of that service was never told to anyone while an incident was open | fixed: owed alerts are kept and sent, a clean run sends them before it closes, and one separate issue is open meanwhile |
| MEDIUM | A run or arm that could not measure made standing findings read as gone, then alert again | fixed |

## PR-1, round 2 (silent-failure-hunter)

| Severity | Finding | Outcome |
|---|---|---|
| MEDIUM | One failed reading held every finding of its arm, so another defect that cleared and returned was silent | fixed: it holds its own subject only |
| MEDIUM | `mt5-probe-timeout` and `manifest-invalid` were missing from the held kinds | `mt5-probe-timeout` added. `manifest-invalid` is not held: it can only repeat an alert. The issue no longer claims a finding is gone, it says "Not in this run" |

LOW, not fixed: the channel issue can stay open when its probe's issue is closed by hand; both probes could open one at the same moment; findings past the twentieth are counted in the alert, not named; `ci-pinned-bin.sh` does not retry a download on a cache miss.

## PR-2 (gsd-code-reviewer, also as silent-failure hunter)

No finding at MEDIUM or above. LOW: without JavaScript the figures stay dashes; a visitor who leaves within the 7 s may take that view's error report along.
