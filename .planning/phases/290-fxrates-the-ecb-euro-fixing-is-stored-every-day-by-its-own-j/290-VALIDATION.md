---
phase: "290"
slug: "fxrates-the-ecb-euro-fixing-is-stored-every-day-by-its-own-j"
# status lifecycle: draft (seeded by plan-phase) → validated (set by validate-phase §6)
status: validated
nyquist_compliant: true
wave_0_complete: true
created: "2026-12-20"
---

# Phase 290 — Validation Strategy

> Per-phase validation contract for feedback sampling during execution. Source: `290-RESEARCH.md` § Validation Architecture.

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | pytest (analytics-service, `asyncio_mode = auto`) + vitest (TS) |
| **Config file** | `analytics-service/pytest.ini`, `analytics-service/pyproject.toml` (mypy), `vitest.config.ts` |
| **Quick run command** | `cd analytics-service && python3 -m pytest tests/test_fx_rates.py tests/test_fx_refresh.py tests/test_backfill_eur_fixings.py -q` |
| **Full suite command** | `cd analytics-service && python3 -m pytest -q` + mypy strict (see RESEARCH) + `npm test` + `npx tsc --noEmit` |
| **Estimated runtime** | ~30 seconds quick; full suites several minutes |

---

## Sampling Rate

- **After every task commit:** the matching quick run (Python or the TS quick run in RESEARCH)
- **After every plan wave:** Python guards (`test_limiter_route_coverage`, `test_raw_5xx_census`, `test_unbounded_select_census`, `test_benchmark_refresh`) + mypy strict + TS quick run + `npx tsc --noEmit`
- **Before `/gsd-verify-work`:** Full suite must be green
- **Max feedback latency:** 60 seconds

---

## Per-Task Verification Map

Filled by the planner per task; every SC row below must map to at least one task.

| Req / SC | Plan / Task | Behavior | Test Type | Automated Command | File Exists | Status |
|----------|-------------|----------|-----------|-------------------|-------------|--------|
| FX-01 / SC-1 | 290-01 T1, T3 | route 200 only on read-back (a)+(b); every other arm 500 `FX_REFRESH_FAILED` | unit | `cd analytics-service && python3 -m pytest tests/test_fx_refresh.py -q -p no:cacheprovider` | ❌ created by 290-01 T1 | ⬜ pending |
| SC-1 / SC-2 | 290-01 T2 | ECB header-name parse, empty observation absent, bad value fails the source, Frankfurter fallback stored under its returned date, chain sized from the Railway measurement | unit | `cd analytics-service && python3 -m pytest tests/test_fx_sources.py -q -p no:cacheprovider` | ❌ created by 290-01 T2 | ⬜ pending |
| SC-1 | 290-03 T2 | service deadline at least 10 s below the TS seam budget (corrected 2026-12-20 at planning: the margin pin lives in its own file, not under `-k deadline` in `test_fx_refresh.py`, because it reads the TS row 290-03 adds) | unit | `cd analytics-service && python3 -m pytest tests/test_fx_refresh_seam_margin.py -q -p no:cacheprovider` | ❌ created by 290-03 T2 | ⬜ pending |
| SC-1 | 290-03 T1, T2 | cron route 401/429/503/200/502, Sentry tag names FX, weekend-old through answers 200 | vitest | `npx vitest run src/app/api/cron/refresh-fx` | ❌ created by 290-03 T1 | ⬜ pending |
| SC-1 | 290-01 T1, 290-03 T1 | rosters/invariants learn the code, the route, the key and the cron | vitest | the vitest commands of 290-01 T1 and 290-03 T1 | edits | ⬜ pending |
| SC-2 | 290-04 T1, T2 | backfill windows, all-rows equality, empty-day absent, exit 1 on short write, NOT PROVEN for a Frankfurter-only window, dry run touches nothing | unit | `cd analytics-service && python3 -m pytest tests/test_backfill_eur_fixings.py -q -p no:cacheprovider` | ❌ created by 290-04 T1 | ⬜ pending |
| SC-3 | 290-02 T1, T2 | `rate_for_day` / `read_eur_rates`: weekend, Good Friday-Easter Monday age 4, Christmas, 5-day missing, later never used, never $1, orientation, named read failure, paging | unit | `cd analytics-service && python3 -m pytest tests/test_fx_rates.py -q -p no:cacheprovider` | ❌ created by 290-02 T1 | ⬜ pending |
| SC-4 | every task | PROOF-01: each plan's neuter records, one per arm (290-01: 31, 290-02: 15, 290-03: 14, 290-04: 13) | neuter/restore | per record, in each plan's SUMMARY | n/a | ⬜ pending |

*Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky*

---

## Wave 0 Requirements

- [ ] `analytics-service/tests/fx_fakes.py`, `test_fx_rates.py`, `test_fx_refresh.py`, `test_backfill_eur_fixings.py`
- [ ] `src/app/api/cron/refresh-fx/route.test.ts`
- [ ] `npm ci` in the worktree

---

## Manual-Only Verifications

| Behavior | Requirement | Why Manual | Test Instructions |
|----------|-------------|------------|-------------------|
| PROD backfill matches ECB value for value | FX-01 / SC-2 | PROD write after merge + Railway deploy; main session runs it | `railway ssh "cd /app && python -m scripts.backfill_eur_fixings"`; read its `compared=… mismatched=0` line; spot-check via Supabase MCP (marker query first) |
| First scheduled FX cron run green on PROD | FX-01 / SC-1 | needs deploy | Vercel cron log for `/api/cron/refresh-fx` 200 the morning after deploy |

---

## Validation Sign-Off

- [ ] All tasks have `<automated>` verify or Wave 0 dependencies
- [ ] Sampling continuity: no 3 consecutive tasks without automated verify
- [ ] Wave 0 covers all MISSING references
- [ ] No watch-mode flags
- [ ] Feedback latency < 60s
- [ ] `nyquist_compliant: true` set in frontmatter

**Approval:** pending
