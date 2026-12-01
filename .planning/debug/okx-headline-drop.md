---
status: resolved
goal: find_root_cause (diagnose only; no fix shipped, per brief)
trigger: "Phase 256 re-derive took the founder's OKX headline from ~21.4% cumulative (CAGR 46.9%, Sharpe 1.33) to ~2.6% (CAGR 5.2%, Sharpe 0.35). Is the -5.2% for 2026-08-02..10-26 real, or an artefact of the R2-02 anchoring, the bills rebuild or the USD conversion?"
created: 2026-11-28
updated: 2026-12-01
---

# Debug: OKX headline drop after the Phase 256 re-derive

PROD, READ ONLY. The marker query ran first and named PRODUCTION. No writes. No ids or USD amounts
in this file (public repo): only percentages, ratios and dates. The detail behind each number is
reproducible with the queries described (csv_daily_returns, api_key_nav_marks, allocator_holdings,
trades `symbol='PORTFOLIO'` rows, funding_fees, Railway backfill-worker logs).

## Verdict

**The drop is real. The old ~21.4% was the artefact.** The new -5.1% for 08-02..10-26 is, if
anything, ~2 points too kind. Neither the R2-02 anchoring nor the USD conversion overstates the
loss: the USD conversion only touches days from 11-21, and the anchor is confirmed by an
independent equity read (below).

## Evidence

All on the Alpha Centauri strategy. Momentum Sphinx and Phoenix Protocol match to within 0.05 pt
in every window.

1. **The stored rows and the headline agree.** `csv_daily_returns` equals the daily returns
   implied by `returns_series` on every day (0 differing days). Windows: before 08-02 -0.19%,
   08-02..10-26 -5.14%, after 10-26 +8.48%.

2. **Splitting the window:**

   | window | new series | independent check | source of check |
   |---|---|---|---|
   | 08-02..08-19 (ETH swap open) | -0.09% | about -2.2% realized, then a step up of about 17% of equity on 08-19 with the position closed | holdings USDT equity, stored `PORTFOLIO` daily-P&L rows |
   | 08-20..09-05 (flat, no position) | 0.00% | flat to the cent for 17 days | holdings |
   | 09-06..10-26 | -5.05% | -5.19% (flat equity on 09-05 to the 10-26 NAV mark) | holdings to the mark |

   The decisive check: the series rolled back from the first mark (R2-02 anchor, realized level at
   10-26) puts the account's level on 08-20..09-05 within **0.07%** of the flat USD equity that
   `allocator_holdings` recorded on those days (read independently of bills and marks). So the R2-02
   anchor and the bills P&L for 09-06..10-26 are complete and correct, with no missing flow. Almost
   all of the window's loss lies there (10-02 alone is -5.4%; 09-07, 09-09, 09-21 and 10-04 are
   each -1.6% to -2.2%). The window's realized days match the stored `PORTFOLIO` rows to within
   about 0.3% where both exist (10-06, 10-09, 10-13, 10-15, 10-22).

3. **08-02..08-26 is funding-only (an artefact, but it flatters the series).** Railway shows the
   11-28 derive read 1304 bills, aggregated to **20** realized days, with funding=253. The bills
   window is 93 days, so it reaches about 08-27. `funding_fees` for 08-02..08-19 sums to exactly
   the -0.09% the series shows. The realized P&L that the stored `PORTFOLIO` rows carry
   (08-03 is a loss of about 3.3% of equity; net about -2% across 08-02..08-12) is missing. So the
   new window should read about -7.2%, not -5.1%.

4. **What the old series must have contained.** The current rows through 11-23 (the old figures'
   end) give +5.8% cumulative and 19.8% volatility. The old figures were 21.4% and 32.6%. The rows
   before 08-02 are unchanged, and the post-mark days are mark-driven in both (old log: `nav marks
   applied (marks=29 since=2026-10-26 gaps=0)`). So the old 08-02..10-26 compounded to about
   +8.8% against -5.1% now, a ratio of about 1.147. The old MDD (-10.15%) is the same 09-19..10-05
   drawdown as the new one (-9.83%) on a base about 3% smaller, which fits the old live-equity
   anchor. The extra +14.7 points and the extra variance (about 0.03 in summed squared returns)
   both fit **one booked day of about +17%**: the 08-19 equity step, which the holdings show
   happened with no position open (ETH upnl was about -0.3% just before the close). That makes it
   an external deposit or transfer, not P&L. Old log (11-24 derive): 1620 bills, **26** realized
   days, against 20 now. The old unbounded archive read reached early August.
   **Inferred, not proven:** no copy of the old rows survives (`csv_daily_returns` has no
   updated_at trigger, so `updated_at` is the first-insert time and proves nothing about
   overwrites), and no old bill is stored.

## Root cause (of the part that is still wrong)

`analytics-service/services/broker_dailies.py:330` (`combine_realized_and_funding`): the D-02
guard that drops funding older than the realized fetch's reach only runs when the caller passes
`realized_reach_start`. **No production caller passes it.** The guard is wired only in
`tests/test_tradesync_legacy_merge.py`. Callers:
`analytics-service/services/job_worker.py:10877` (non-switched derive) and
`analytics-service/services/unit_switch_series.py:337` and `:351` (both USD-segment engine runs,
the R2-02 one included). So funding, which reaches back to 08-02, opens the series about 25 days
before the bills reach (08-27), and those days are rebuilt as funding-only. Because the derive is
authoritative over its span (reconcile delete, `job_worker.py` around :12460), this also
**overwrites** the real realized rows that earlier derives had stored for those days. Every nightly
derive repeats this as the reach moves forward. This is the defect D-02 itself describes ("a flat
stretch invented across days the realized side never saw"). It predates Phase 256. Phase 256 did
not cause it.

**Fix recommendation (not applied):** pass
`realized_reach_start=(now - OKX_BILLS_REACH_DAYS)` (the bills walk's real start) from all three
call sites. The span then starts at the bills reach, and the reconcile hull no longer covers older
stored rows, so they are kept. Pin it with a test where funding is older than the bills reach and
a stored realized row inside that gap survives the derive. The rows already flattened for
08-02..08-26 are not recoverable from bills (out of reach). The stored `PORTFOLIO` rows and the
Phase 259 archive could restore them, which is a separate decision. Also note the 08-19 step: if
those days are ever rebuilt from an archive, the transfer must arrive as a flow, or the old +17%
artefact comes back.

## The 11-24..11-26 mark gap

- Cause: `job_worker.py` reads equity (around :10100) **before** the realized and funding
  refusal returns (`_refuse_incomplete_read`, :10185 to :10333). It builds and stores the NAV mark
  only afterwards (around :10608 to :10657). A derive that refuses therefore throws away a good
  equity read, and that day's mark is lost for good: a past day cannot be re-marked from a live
  balance. The three refused nights (Phase 232's refusal) are exactly the three missing marks.
- Effect: 11-27 carries the 11-23 to 11-27 move (-3.0%) as one daily return. Cumulative return
  is exact, but volatility, Sharpe and Sortino see three fewer days. The days are named in
  `data_quality_flags.mark_gap_days` and in key_inputs, which is the designed NAVMTM D-05
  behaviour. No `src/` surface reads that flag, so it is invisible to a viewer.
- **Worth routing: yes, as one MEDIUM data-integrity item for Phase 261 UNITSWITCHEDGES** (or the
  marks owner). The issue is not the 3 days, which are small. It is that any future refusal
  silently and permanently deletes marks. Recommended fix: store the mark when the equity read
  succeeds, before the realized-read verdict (the mark does not depend on bills), or disclose
  `mark_gap_days` on the KPI note. `allocator_holdings` has end-of-day snapshots for all three
  missing days, so the gap could also be priced from them. Whether a holdings snapshot is mark
  grade is a decision for the owner.

## Eliminated

- R2-02 first-mark anchor inflating or deflating pre-mark returns: eliminated by the 0.07%
  agreement with flat holdings equity on 08-20..09-05.
- USD conversion: it applies only to the coin segment (from 11-21), which matches the marks
  exactly.
- Missing flows in 09-06..10-26: eliminated by the same agreement.

## Closed 2026-12-01 (v1.22 milestone close)

Founder decision 2026-12-01 at the v1.22 close: "Acknowledge, resolve 2 debug (Recommended)". The session is marked resolved. Phase 262 OKXREACHGUARD was booked from this diagnosis and is complete: PR-1 v0.133.121.0 (#1430) and PR-2 v0.133.124.0 (#1432); the PROD restore of 2026-08-02..08-19 was done on 2026-11-28; verification passed on 2026-11-29. The edges 262 routed are owned by Phase 263 OKXREACHEDGES (v1.23).
