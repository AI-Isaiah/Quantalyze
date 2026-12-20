# Phase 290: FXRATES - Discussion Log

> **Audit trail only.** Do not use as input to planning, research, or execution agents.
> Decisions are captured in CONTEXT.md — this log preserves the alternatives considered.

**Date:** 2026-12-20
**Phase:** 290-fxrates
**Areas discussed:** Storage, Read rule, Refresh job, Backfill (no question put to the founder: the phase agent may not ask, and every hard-to-reverse choice was already settled by P-4 / F-1, the ROADMAP and STACK.md)

---

## Storage

| Option | Description | Selected |
|--------|-------------|----------|
| `benchmark_prices` rows, `symbol='EUR'` | No migration; row date is the fixing date; table already service_role-write-only | ✓ |
| New `fx_rates` table | PITFALLS recommendation; migration under V-3 | |

**Choice:** `benchmark_prices` (STACK.md recommendation; ROADMAP allows either). PITFALLS conflict named in CONTEXT.

## Read rule

| Option | Description | Selected |
|--------|-------------|----------|
| Age limit: newest fixing f <= D with D - f <= 4 | P-4 / F-1 wording; 4 = Thursday before Good Friday to Easter Monday | ✓ |
| STACK TARGET-calendar carry | Superseded by F-1, which came after the research | |
| Never carry | Every weekend incomplete; contradicts P-4 | |

## Refresh job

| Option | Description | Selected |
|--------|-------------|----------|
| Own service route + own Vercel cron + own seam budget | SC-1: a FX failure pages as FX | ✓ |
| Inside the BTC refresh | Rejected by SC-1 and STACK | |

## Backfill

| Option | Description | Selected |
|--------|-------------|----------|
| Script, full ECB history, windowed fetch | One full-history ECB request timed out at 90 s from Railway | ✓ |
| Migration seed | Forbidden (PITFALLS, data-dependence lint) | |

## Decided autonomously

[auto] [Read rule] — Q: "Where does the reader live?" → Selected: "new module services/fx_rates.py" (reversible technical — decided autonomously: internal module, no callers yet)
[auto] [Read rule] — Q: "Reader return shape" → Selected: "(rate, fixing_date) or a named missing marker, plus a dense range helper" (reversible technical — decided autonomously: no consumer before 291)
[auto] [Refresh] — Q: "Alarm rule without a TARGET calendar" → Selected: "source failure, read-back mismatch, or newest fixing over the 4-day limit for yesterday" (reversible technical — decided autonomously: alarm logic only)
[auto] [Refresh] — Q: "Empty EUR table on first run" → Selected: "short recent window; history is the script's job" (reversible technical — decided autonomously: one branch)
[auto] [Backfill] — Q: "How far back" → Selected: "full ECB series from 1999-01-04" (reversible technical — decided autonomously: rows deletable by service_role)
[auto] [Tests] — Q: "Test approach" → Selected: "offline pytest fixtures and oracle cases; TS tests mirror refresh-benchmark" (reversible technical — decided autonomously: tests only)

## Claude's Discretion

Route paths, cron minute, budget numbers, names.

## Deferred Ideas

TS reader twin and toggle (296); consumers (291); other ECB currencies; dedicated fx_rates table.
