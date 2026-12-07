---
phase: "266"
slug: "keyaheadcap-the-no-advance-weekly-cap-releases-when-a-strate"
status: draft
nyquist_compliant: false
wave_0_complete: false
created: "2026-12-06"
---

# Phase 266 — Validation Strategy

> Per-phase validation contract for feedback sampling during execution. Source: `266-RESEARCH.md` § Validation Architecture.

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | SQL gate on pg-lane plus the mutation runner (RED-UNDER twins); pytest (from `analytics-service/` only); vitest for the census pins |
| **Config file** | `supabase/tests/test_ledger_refresh_fanout.sql` (apply list), `analytics-service/pytest.ini`, `scripts/mutation-floors.mjs` |
| **Quick run command** | `bash scripts/pg-lane/run.sh --workdir <scratch> --apply <gate apply list> --gate supabase/tests/test_ledger_refresh_fanout.sql` (~3 s); `cd analytics-service && python3 -m pytest tests/test_key_mode_linked_strategy_recompute.py tests/test_ledger_refresh_gates.py -q` (~15 s) |
| **Full suite command** | mutation runner `--file supabase/tests/test_ledger_refresh_fanout.sql` (~2.5 min), `npm run schema:functions:check`, `node scripts/lint-sql-gates.mjs`, `node scripts/lint-migration-data-dependence.mjs`, mypy strict as CI runs it, the census vitest files |
| **Estimated runtime** | ~4 minutes |

---

## Sampling Rate

- **After every task commit:** the lane gate run or the helper pytest file
- **After every plan wave:** the full suite command
- **Before `/gsd-verify-work`:** full suite green, then CI green bound to the head SHA
- **Max feedback latency:** 180 seconds

---

## Per-Task Verification Map

| Behaviour | Test Type | Automated Command | RED on pre-fix code (PROOF-01) | Status |
|-----------|-----------|-------------------|--------------------------------|--------|
| B1: a key-ahead, cap-shaped strategy is admitted | SQL gate arm KA1 | lane gate run | the gate without the new migration fails at KA1 (0 jobs, expected 1); the twin neuters the candidate conjunct | ⬜ pending |
| B2: key rows on or before the last return date keep the cap | SQL gate arm KA2 | lane gate run | twin `>` → `>=` fails at KA2 | ⬜ pending |
| B3: the skip row never names a key-ahead strategy that lost its slot | SQL gate arm SK5 | lane gate run | twin neuters the skip-statement conjunct, fails at SK5 | ⬜ pending |
| Existing NA/SK/other arms stay true | SQL gate | lane gate run | n/a (unchanged) | ⬜ pending |
| B4: the helper enqueues a key-ahead derive despite a completed refresh | pytest | helper pytest file | rewritten test fails on the unmodified helper | ⬜ pending |
| Helper marks-paused weekly and 20 h cooldown unchanged | pytest | helper pytest file | n/a (unchanged) | ⬜ pending |
| Python gates follow the new definer | pytest | `tests/test_ledger_refresh_gates.py` | gates 3a/3b fail without the pointer move | ⬜ pending |
| Census and floors consistent | vitest | the census test files | each fails stale-low until the pins move | ⬜ pending |

*Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky*

---

## Wave 0 Requirements

Existing infrastructure covers all phase requirements (no new framework or test file; the gate file gains its apply-list entries and arms in plan 01).

---

## Manual-Only Verifications

| Behavior | Why Manual | Test Instructions |
|----------|------------|-------------------|
| The three strategies (prober tags 6c8f6fec, a1697b00, bd9af788) get a strategy derive at the next :25 tick after the PROD apply, and their strategy-mode series reaches their key's newest day | needs the live PROD apply | PROD read through the Supabase MCP, marker query first, read only; a reading after ~2026-12-09 16:25Z cannot tell the fix from the window expiring, so it then rests on the lane arms plus the live body read and says so |

---

## Validation Sign-Off

- [ ] All tasks have `<automated>` verify or Wave 0 dependencies
- [ ] Sampling continuity: no 3 consecutive tasks without automated verify
- [ ] Wave 0 covers all MISSING references
- [ ] No watch-mode flags
- [ ] Feedback latency < 180s
- [ ] `nyquist_compliant: true` set in frontmatter

**Approval:** pending
