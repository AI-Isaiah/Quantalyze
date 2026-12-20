---
phase: "289"
slug: "bookaum-the-book-shows-one-aum-figure-made-of-each-key-s-cap"
status: draft
nyquist_compliant: false
wave_0_complete: false
created: "2026-12-20"
---

# Phase 289 — Validation Strategy

> Per-phase validation contract for feedback sampling during execution. Source: 289-RESEARCH.md § 9.

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | pytest 9.0.2 (`analytics-service/pytest.ini`, `asyncio_mode = auto`); vitest + testing-library for the UI PR |
| **Config file** | `analytics-service/pytest.ini`, `analytics-service/pyproject.toml` (mypy), `vitest.config.ts` |
| **Quick run command** | `cd analytics-service && python3 -m pytest tests/test_allocator_equity_terminals.py tests/test_aum_venue_oracles.py tests/test_nav_marks_compose_roundtrip.py -x -q` |
| **Full suite command** | `cd analytics-service && python3 -m pytest -q && mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py` |
| **Estimated runtime** | quick ~30 s; the 22 compose-touching files ~18 s; full suite several minutes |

---

## Sampling Rate

- **After every task commit:** the quick run command.
- **After every plan wave:** the 22 compose-touching files (`grep -lE 'compose_allocator_equity|run_derive_allocator_equity_job|allocator_equity_compose' tests/*.py`) plus mypy strict.
- **Before `/gsd-verify-work`:** the full suite and mypy must be green; the UI PR's vitest suite green.
- **Max feedback latency:** 60 seconds.

---

## Per-Task Verification Map

Requirement-level map (RESEARCH § 9, corrected by the planner 2026-12-20 to the files the plans write; backend paths are relative to `analytics-service/`):

| Requirement | Behavior | Test Type | Automated Command / File | File Exists |
|-------------|----------|-----------|--------------------------|-------------|
| BAUM-01 | terminals sum to the curve's last point on every fixture shape; a tampered level raises `NavReconstructionError` | unit | `tests/test_allocator_equity_terminals.py` | ❌ W0 |
| BAUM-01 | payload minus the new fields is byte-equal to the pinned sha | unit | `tests/test_allocator_equity_writer_basis.py` | ✅ (new test) |
| BAUM-02 | oracle A (leveraged perp), oracle B (no double count), OKX, Bybit, MT5 through the real venue read | integration | `tests/test_aum_venue_oracles.py` | ❌ W0 |
| BAUM-03 | a key with no holdings rows has a terminal; omitted keys are named | unit | terminals file | ❌ W0 |
| BAUM-05 | venue by arm basis table through the real derive; legacy rows give `basis: null` | integration | `tests/test_aum_basis.py` | ❌ W0 |
| BAUM-02 (MT5 credit) | stored present, absent, NaN, non-numeric | unit | `tests/test_allocator_positions_non_ccxt.py` | ✅ |
| EXPO-02 | compose path never reads holdings or notional (source scan) | unit | `tests/test_aum_basis.py` | ❌ W0 |
| BAUM-01/03/04/05, EXPO-02 (UI) | S1, S2, S3, S9, G1, G2, G4, G5 | vitest, Playwright | UI PR files (per-task table below) | ❌ UI W0 |

Per-task map (filled by the planner from the 13 PLAN.md files; the command column names the test files of each task's first `<automated>` command, and every UI and backend task's own `<verify>` holds the exact command):

| Task | Wave | Requirement | Test Type | Automated command (test files) | Status |
|------|------|-------------|-----------|-------------------------------|--------|
| 289-01 T1 (tracer) | 1 | BAUM-01, BAUM-03 | unit | pytest `test_allocator_equity_terminals.py`, `test_allocator_equity_writer_basis.py`, `test_nav_marks_compose_roundtrip.py`; the 22-file compose census; mypy strict | ⬜ |
| 289-01 T2 | 1 | BAUM-01, BAUM-03 | unit | pytest terminals, writer-basis, `test_derive_allocator_equity_job.py` | ⬜ |
| 289-01 T3 | 1 | BAUM-03 | unit | pytest terminals; compose census; mypy strict | ⬜ |
| 289-02 T1 (tracer) | 2 | BAUM-05 | integration | pytest `test_aum_basis.py`, roundtrip, terminals; the derive census; mypy strict | ⬜ |
| 289-02 T2 | 2 | BAUM-05, BAUM-02 | integration | pytest `test_aum_basis.py`, `test_allocator_equity_dropped_day_pnl.py` | ⬜ |
| 289-02 T3 | 2 | EXPO-02 | unit | pytest `test_aum_basis.py -k "never_reads_holdings or planted_read"`; full suite | ⬜ |
| 289-03 T1 (tracer) | 2 | BAUM-02 | integration | pytest `test_aum_venue_oracles.py` | ⬜ |
| 289-03 T2 | 2 | BAUM-02 | integration | pytest oracles; compose census | ⬜ |
| 289-03 T3 | 2 | BAUM-02 | integration | pytest oracles; mypy strict | ⬜ |
| 289-04 T1 (tracer) | 1 | BAUM-02 | unit | pytest `test_allocator_positions_non_ccxt.py`, `test_allocator_positions.py`; mypy strict | ⬜ |
| 289-04 T2 | 1 | BAUM-02 | unit | pytest positions `-k credit` | ⬜ |
| 289-05 T1 (tracer) | 3 | BAUM-01 | vitest | `GlancePanel.test.tsx`; typecheck | ⬜ |
| 289-05 T2 | 3 | BAUM-01, EXPO-02 | vitest | `aum-breakdown.test.ts`, `aum-breakdown-literal-pin.test.ts`, `GlancePanel.test.tsx` | ⬜ |
| 289-05 T3 | 3 | EXPO-02 | vitest | allocations directory, `aum-source-census.test.ts`, censuses; typecheck | ⬜ |
| 289-06 T1 (tracer) | 4 | BAUM-03 | vitest | `StrategyBreakdownTable.test.tsx`, `aum-source-census.test.ts`, degrade scan | ⬜ |
| 289-06 T2 | 4 | BAUM-03, BAUM-05 | vitest | allocations directory, `aum-breakdown.test.ts`, `degrade-warnings.test.tsx`, degrade scan; typecheck | ⬜ |
| 289-07 T1 (tracer) | 5 | BAUM-03 | vitest | `queries.my-allocation.test.ts`, `StrategyBreakdownTable.test.tsx`, unbounded-select census; typecheck | ⬜ |
| 289-07 T2 | 5 | BAUM-03 | Playwright (seeded local lane) | `reflow-sweep-authed.spec.ts`, `axe-app-wide.spec.ts --grep 'one-strategy\|several-strategy\|profile exchanges'` with the seed env asserted; `run.sh --assert-teardown` | ⬜ |
| 289-08 T1 (tracer) | 6 | BAUM-03 | vitest | `NotInAumList.test.tsx`, `queries.my-allocation.test.ts` | ⬜ |
| 289-08 T2 | 6 | BAUM-03 | vitest | `NotInAumList.test.tsx`, literal pin, `degrade-warnings.test.tsx` | ⬜ |
| 289-08 T3 | 6 | BAUM-03 | vitest | allocations directory, degrade scan, copy and public-truth censuses; typecheck | ⬜ |
| 289-09 T1 (tracer) | 4 | EXPO-02, BAUM-01 | vitest | `AllocationsTabs.addalloc.test.tsx`, `AddAllocationFlow.test.tsx` | ⬜ |
| 289-09 T2 | 4 | EXPO-02 | vitest | allocations directory, copy census; typecheck | ⬜ |
| 289-09 T3 | 4 | EXPO-02 | vitest | commit route directory (new `route.allocation-aum.test.ts`), `AddAllocationFlow.test.tsx`, unbounded-select census; typecheck | ⬜ |
| 289-10 T1 (tracer) | 4 | EXPO-02 | vitest | `HoldingsTabPanel.positions-header`, `.unpriced-check`, `.dust` tests | ⬜ |
| 289-10 T2 | 4 | EXPO-02 | vitest | allocations directory, copy census, degrade scan; typecheck | ⬜ |
| 289-11 T1 (tracer) | 4 | BAUM-04 | vitest | `src/components/exchanges` | ⬜ |
| 289-11 T2 | 4 | BAUM-04, BAUM-05 | vitest | exchanges, unbounded-select, copy and aum-source censuses; typecheck | ⬜ |
| 289-12 T1 | 7 | (founder checkpoint) | none: `checkpoint:decision` | — | ⬜ |
| 289-12 T2 | 7 | BAUM-01 | vitest | `glossary.test.ts`, allocations components, copy-census scan and census | ⬜ |
| 289-12 T3 | 7 | EXPO-02 | vitest | allocations directory, aum-source and copy censuses; typecheck | ⬜ |
| 289-13 T1 | 7 | (founder checkpoint) | none: `checkpoint:decision` | — | ⬜ |
| 289-13 T2 | 7 | BAUM-03 | vitest | `NotInAumList.test.tsx`, `degrade-warnings.test.tsx`, degrade scan | ⬜ |
| 289-13 T3 | 7 | BAUM-04, BAUM-05 | vitest | `StrategyBreakdownTable.test.tsx`, exchanges, copy census; typecheck | ⬜ |

*Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky*

---

## Wave 0 Requirements

- [ ] `analytics-service/tests/test_allocator_equity_terminals.py`
- [ ] `analytics-service/tests/test_aum_venue_oracles.py`, with a `derive_key_ccxt` sibling that leaves `fetch_account_equity_and_upnl_usd` real
- [ ] pinned tests updated in the same commit as the code that breaks them (RESEARCH § 6)
- [ ] UI: `npm ci` in the worktree

---

## Manual-Only Verifications

| Behavior | Requirement | Why Manual | Test Instructions |
|----------|-------------|------------|-------------------|
| `mt5linux` forwards `credit` on PROD | MT5 credit ruling | needs a live gateway poll after deploy | after the backend deploy, read one MT5 `allocator_holdings.raw_payload` through the Supabase MCP (marker first) |
| Terminals appear on PROD rows and sum to the curve | BAUM-01 | needs the nightly recompute after deploy | read each book's `equity_curve` payload through the MCP after the next run |

---

## Validation Sign-Off

- [ ] All tasks have `<automated>` verify or Wave 0 dependencies
- [ ] Sampling continuity: no 3 consecutive tasks without automated verify
- [ ] Wave 0 covers all MISSING references
- [ ] No watch-mode flags
- [ ] Feedback latency < 60s
- [ ] `nyquist_compliant: true` set in frontmatter

**Approval:** pending
