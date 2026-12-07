# Phase 266: KEYAHEADCAP - Discussion Log

**Date:** 2026-12-06
**Mode:** smart discuss (autonomous, single phase). The founder's one real decision was taken before booking.

## Founder ruling (taken before booking, relayed by the coordinator)

| Question | Options | Chosen |
|----------|---------|--------|
| Narrow Phase 214's "weekly cap, never exclude" so the cap releases when a strategy's key has newer days? | Narrow the cap (Recommended); keep the cap as ruled | "Narrow the cap (Recommended)" (founder, 2026-12-06, verbatim) |

## Decided autonomously

[auto] [Predicate] — Q: "Which key-mode signal releases the cap?" → Selected: "any key-mode csv_daily_returns row of the strategy's own api_key_id dated after lrs.last_return_date" (reversible technical — decided autonomously: one conjunct in one forward migration)
[auto] [Skip count] — Q: "Narrow the skip-count statement too?" → Selected: "yes, the identical conjunct" (reversible technical — decided autonomously: keeps the skip row's meaning, same migration)
[auto] [Helper] — Q: "Mirror the conjunct in the helper or drop the arm?" → Selected: "drop the no-advance arm" (reversible technical — decided autonomously: the arm is provably false where the helper evaluates it)
[auto] [Helper logging] — Q: "Add a log line when the helper skips inside its window?" → Selected: "no new log line" (reversible technical — decided autonomously: outside the root cause; deferred)
