---
phase: "291"
slug: "fxconvert-every-non-usd-account-counts-in-usd-and-a-day-with"
# status lifecycle: draft (seeded by plan-phase) → validated (set by validate-phase §6)
status: draft
nyquist_compliant: false
wave_0_complete: false
created: "2026-12-21"
---

# Phase 291 — Validation Strategy

> Per-phase validation contract for feedback sampling during execution. Derived from `291-RESEARCH.md` § Validation Architecture; that section's PROOF-01 neuter table binds every plan SUMMARY (V-2).

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | pytest 9.0.2 (`analytics-service/pytest.ini`, `asyncio_mode = auto`); vitest (`vitest.config.ts`) |
| **Config file** | `analytics-service/pytest.ini`, `analytics-service/pyproject.toml`, `vitest.config.ts` |
| **Quick run command** | `cd analytics-service && python3 -m pytest tests/test_native_to_usd.py tests/test_account_unit.py tests/test_price_rule.py tests/test_fx_rates.py -q -p no:cacheprovider` |
| **Full suite command** | `cd analytics-service && python3 -m pytest -q -p no:cacheprovider && mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py`; TS: `npx vitest run && npm run typecheck && npm run lint` |
| **Estimated runtime** | quick ~20 s; full pytest several minutes; vitest several minutes |

---

## Sampling Rate

- **After every task commit:** the quick command plus `mypy --strict` on the touched module (and the touched vitest file for TS tasks)
- **After every plan wave:** the full suite command
- **Before `/gsd-verify-work`:** full suite green, and CI green bound to the head SHA with the expected check count
- **Max feedback latency:** 60 seconds for the quick command

---

## Per-Task Verification Map

Filled by the planner per task; the requirement map below is the floor every plan must cover.

| Req | Behavior | Test Type | Automated Command | File Exists | Status |
|-----|----------|-----------|-------------------|-------------|--------|
| FX-02 | EUR series through the converter: orientation 1.08, weekend/holiday carry, 5-day gap absent (both runtimes) | oracle | `python3 -m pytest tests/test_native_to_usd.py -q`; `npx vitest run src/lib/factsheet/native-to-usd.test.ts` | extend | ⬜ pending |
| FX-02 | registry routes by unit; no native consumer reads BTC closes for a non-BTC unit | unit + census | `python3 -m pytest tests/test_native_price_sources.py tests/test_native_price_census.py -q` | ❌ W0 | ⬜ pending |
| FX-02 | EUR key-mode derive prices anchor, flows and marks with EUR rates | integration (fakes) | `python3 -m pytest tests/test_derive_allocator_equity_job.py -q -k "eur or native"` | rewrite (PR-B) | ⬜ pending |
| FX-02 | EUR strategy still refused (A-2) | unit | `python3 -m pytest tests/test_mt5_derive_branch.py -q -k unsupported_currency` | ✅ unchanged | ⬜ pending |
| FX-02 | OKX `totalEq` not converted twice | unit | `python3 -m pytest tests/test_fx03_eur_valuation.py -q -k totaleq` | ❌ W0 | ⬜ pending |
| FX-02 | mixed book USD + BTC + EUR sums by hand | compose | `python3 -m pytest tests/test_allocator_equity_native_unpriced.py -q -k mixed` | new | ⬜ pending |
| FX-03 | EUR/EURC/EURI at the ECB rate; no rate is a named gap, never $1 or $0 (RED first on today's code) | unit | `python3 -m pytest tests/test_fx03_eur_valuation.py -q` | ❌ W0 | ⬜ pending |
| FX-06 | EUR hole names key and day; other keys/days unchanged; book trustworthy | compose | `python3 -m pytest tests/test_allocator_equity_native_unpriced.py -q` | new cases | ⬜ pending |
| FX-06 | `input` present-only for non-BTC; TS reader: absent = BTC, unknown logged | unit | `npx vitest run src/lib/queries.my-allocation.test.ts` | extend | ⬜ pending |
| FX-06 | S1 line grouped by (input, day), S2 row, G8 | component | `npx vitest run "src/app/(dashboard)/allocations"` | PR-UI, new | ⬜ pending |

*Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky*

---

## Wave 0 Requirements

- [ ] `analytics-service/tests/test_native_price_sources.py`, `test_native_price_census.py`, `test_fx03_eur_valuation.py`
- [ ] EUR cases in `analytics-service/tests/fixtures/native_to_usd_oracle.json`, read by both oracle tests
- [ ] `npm ci` in the plan worktree (no `node_modules`)

---

## Manual-Only Verifications

| Behavior | Requirement | Why Manual | Test Instructions |
|----------|-------------|------------|-------------------|
| A real EUR-denominated MT5 or exchange account converts on PROD | FX-02 | PROD holds no EUR key (measured 2026-12-21); fixture-verified only | After 155.2 passes and PR-B deploys, the founder adds a EUR account at Profile → Exchanges; read its `key_inputs` and the book curve via MCP |
| Real EUR/EURC/EURI balances on OKX or Bybit | FX-03 | PROD holds no euro holdings row | When a euro balance exists, compare its holdings row mark to that day's ECB fixing |
| The S1 incomplete line in the founder's browser | FX-06 | Needs 289's UI deployed and an incomplete latest day | Seeded check in the signed-in admin browser after PR-UI deploys |

---

## Validation Sign-Off

- [ ] All tasks have `<automated>` verify or Wave 0 dependencies
- [ ] Sampling continuity: no 3 consecutive tasks without automated verify
- [ ] Wave 0 covers all MISSING references
- [ ] No watch-mode flags
- [ ] Feedback latency < 60s
- [ ] `nyquist_compliant: true` set in frontmatter

**Approval:** pending
