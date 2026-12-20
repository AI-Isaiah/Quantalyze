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

Filled by the planner per task. Requirement-level map (RESEARCH § 9):

| Requirement | Behavior | Test Type | Automated Command / File | File Exists |
|-------------|----------|-----------|--------------------------|-------------|
| BAUM-01 | terminals sum to the curve's last point on every fixture shape; a tampered level raises `NavReconstructionError` | unit | `tests/test_allocator_equity_terminals.py` | ❌ W0 |
| BAUM-01 | payload minus the new fields is byte-equal to the pinned sha | unit | `tests/test_allocator_equity_writer_basis.py` | ✅ (new test) |
| BAUM-02 | oracle A (leveraged perp), oracle B (no double count), OKX, Bybit, MT5 through the real venue read | integration | `tests/test_aum_venue_oracles.py` | ❌ W0 |
| BAUM-03 | a key with no holdings rows has a terminal; omitted keys are named | unit | terminals file | ❌ W0 |
| BAUM-05 | venue by arm basis table; legacy rows give `basis: null` | integration | oracles file | ❌ W0 |
| MT5 credit | stored present, absent, NaN, non-numeric | unit | `tests/test_allocator_positions_non_ccxt.py` | ✅ |
| EXPO-02 | compose path never reads holdings or notional (source scan) | unit | terminals file | ❌ W0 |
| BAUM-01/03/04/05, EXPO-02 (UI) | S1, S2, S3, S9, G1, G2, G4, G5 | vitest | UI PR files | ❌ UI W0 |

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
