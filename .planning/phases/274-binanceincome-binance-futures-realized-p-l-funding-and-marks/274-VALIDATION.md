---
phase: "274"
slug: "binanceincome-binance-futures-realized-p-l-funding-and-marks"
# status lifecycle: draft (seeded by plan-phase) → validated (set by validate-phase §6)
status: draft
nyquist_compliant: false
wave_0_complete: false
created: "2026-12-07"
---

# Phase 274 — Validation Strategy

> Per-phase validation contract for feedback sampling during execution.

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | pytest (+ pytest-asyncio, xdist), mypy 2.4.0 strict, vitest for one TS pin |
| **Config file** | `analytics-service/pyproject.toml`, `analytics-service/tests/conftest.py` |
| **Quick run command** | `cd analytics-service && .venv/bin/python -m pytest tests/test_ccxt_implicit_contract.py tests/test_binance_income_walk.py -q --no-cov -p no:cacheprovider` |
| **Full suite command** | `cd analytics-service && pytest -n auto --dist loadgroup --cov=services --cov=routers --cov=main_worker --cov-report=term-missing --cov-fail-under=80` |
| **Type gate** | `cd analytics-service && mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py` |
| **Estimated runtime** | quick ~10 s; touched-module set ~90 s at `-n 4` |

---

## Sampling Rate

- **After every task commit:** the quick command plus the touched test module.
- **After every plan wave:** `tests/test_exchange_harness.py tests/test_exchange.py tests/test_funding_fetch.py tests/test_fetch_mark_prices.py tests/test_walletoffset_probe.py tests/test_derivegaps_probe.py tests/test_okx_reach_guard.py tests/test_job_worker_sync_funding.py tests/test_daily_pnl_read_verdict.py tests/test_derive_broker_dailies_dualmode.py tests/test_nav_twr.py tests/test_cron_router.py tests/test_sync_trades_store_truth.py` at `-n 4`, plus mypy.
- **Before verify:** full suite and mypy green; `npx vitest run src/lib/freshness.trade-fetch-venues.test.ts` green.
- **Max feedback latency:** 120 seconds.

---

## Per-Task Verification Map

Filled by the planner per task (see each PLAN's `<verify>`). Requirement map (RESEARCH, Validation Architecture):

| Criterion | Behavior | Test Type | Automated Command | File Exists | Status |
|-----------|----------|-----------|-------------------|-------------|--------|
| VDATA-01 SC-1 | every implicit name exists on ccxt 4.5.89; version equals pin; planted wrong names caught | unit (AST) | `pytest tests/test_ccxt_implicit_contract.py -q --no-cov` | ❌ W0 | ⬜ pending |
| VDATA-01 SC-2 | realized walk: windows, clamp, order independence, ceiling, dedupe, atomic rows | unit | `pytest tests/test_binance_income_walk.py -q --no-cov` | ❌ W0 | ⬜ pending |
| VDATA-01 SC-2 | funding: same walker and start, dedupe, ceiling raises | unit | `pytest tests/test_funding_fetch.py tests/test_binance_income_walk.py -k funding -q --no-cov` | partial | ⬜ pending |
| VDATA-01 SC-2 | deadline and truncation flags reach the verdict | unit | `pytest tests/test_daily_pnl_read_verdict.py tests/test_derive_broker_dailies_dualmode.py -q --no-cov` | ✅ edit | ⬜ pending |
| VDATA-01 SC-2 | derive with the real combiner: no row before the reach from an old deposit; stored older rows survive | integration | `pytest tests/test_okx_reach_guard.py -k binance -q --no-cov` | ❌ W0 class | ⬜ pending |
| VDATA-01 SC-2 | marks names exist and are called | unit | `pytest tests/test_exchange.py tests/test_fetch_mark_prices.py -k mark -q --no-cov` | ✅ edit | ⬜ pending |
| VDATA-01 SC-4 | probe view resolves the real fapi names, refuses writes | unit | `pytest tests/test_derivegaps_probe.py -q --no-cov` | ✅ edit | ⬜ pending |
| VDATA-01 SC-3 | 187's six criteria and census recorded | doc | VERIFICATION + SUMMARY | n/a | ⬜ pending |

*Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky*

---

## Wave 0 Requirements

- [ ] `analytics-service/tests/_binance_income.py` — window-honouring fake
- [ ] `analytics-service/tests/test_ccxt_implicit_contract.py` — scan, binding, allowlist, pin, self-tests
- [ ] `analytics-service/tests/test_binance_income_walk.py` — walker, realized, funding, ceiling, atomic, shared start
- [ ] a Binance class in `analytics-service/tests/test_okx_reach_guard.py` — flows-bound derive gate

---

## Manual-Only Verifications

| Behavior | Requirement | Why Manual | Test Instructions |
|----------|-------------|------------|-------------------|
| PROD reading before and after deploy | VDATA-01 (187 SC-1, SC-5) | needs PROD read through the Supabase MCP | marker query, then the Binance key / key_inputs count query from CONTEXT; record both |
| Live Binance result ordering and older-`startTime` behaviour | VDATA-01 | 0 Binance keys; credentials may not be entered | recorded as unverified; the design does not depend on either |

---

## Validation Sign-Off

- [ ] All tasks have `<automated>` verify or Wave 0 dependencies
- [ ] Sampling continuity: no 3 consecutive tasks without automated verify
- [ ] Wave 0 covers all MISSING references
- [ ] No watch-mode flags
- [ ] Feedback latency < 120s
- [ ] `nyquist_compliant: true` set in frontmatter

**Approval:** pending
