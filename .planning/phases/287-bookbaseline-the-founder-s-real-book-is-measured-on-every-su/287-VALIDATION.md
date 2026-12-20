---
phase: "287"
slug: "bookbaseline-the-founder-s-real-book-is-measured-on-every-su"
# status lifecycle: draft (seeded by plan-phase) → validated (set by validate-phase §6)
# audit-milestone §5.5 distinguishes NOT-VALIDATED (draft) from PARTIAL (validated + nyquist_compliant: false) (#2117)
status: draft
nyquist_compliant: false
wave_0_complete: false
created: "2026-12-20"
---

# Phase 287 — Validation Strategy

> Per-phase validation contract for feedback sampling during execution. Records-only phase: no test framework, no gate, no source file. Validation is the seven inline checks of `287-RESEARCH.md` § 6, run over tracked text and the untracked capture directory.

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | none (records only); `bash`, `grep -a`, `jq`, `shasum -a 256`, `cmp`, `node` |
| **Config file** | none |
| **Quick run command** | check 1 (cell citations) and check 7 (leak scan and diff scope) on the file just written |
| **Full suite command** | checks 1-7 of `287-RESEARCH.md` § 6, then `npx tsx scripts/check-planning-hygiene.ts` and `node scripts/verify-plan-anchors.mjs` per plan |
| **Estimated runtime** | ~10 seconds |

---

## Sampling Rate

- **After every task commit:** checks 1 and 7 on the file just written
- **After every plan wave:** checks 1-7
- **Before `/gsd-verify-work`:** checks 1-7 green, the hygiene script exit 0, the negative control recorded RED
- **Max feedback latency:** 10 seconds

---

## Per-Task Verification Map

Filled by the plans' `<verify>` blocks. Each BASE requirement maps to the checks below.

| Requirement | Behavior | Checks |
|-------------|----------|--------|
| BASE-01 | OKX, Bybit, MT5 USD and MT5 BTC keys held; no EUR account and no Binance key recorded | roster lines present in `287-BASELINE.md` Part A (grep) |
| BASE-02 | every surface figure per key and per book, bound to its source column and read time, beside the venue's stored reading | checks 1-6 |
| BASE-03 | credit verdict and its source per MT5 key; covered and unseen wallets per OKX and Bybit key; identity line per book and venue | checks 1, 3, 7 |
| (safety) | no ids, account numbers, emails or home paths in tracked text | check 7 plus the planning-hygiene script |

*Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky*

---

## Wave 0 Requirements

- [ ] The capture directory with its `raw/` files and the untracked `labels.json`, sealed by the tracked `287-CAPTURE-MANIFEST.md`, exists before the composing plans start (Plan 03's output; the protocol is Plan 01 and the checks script Plan 02).

*No framework install.*

---

## Manual-Only Verifications

| Behavior | Requirement | Why Manual | Test Instructions |
|----------|-------------|------------|-------------------|
| The capture itself (PROD reads, screen pass, venue docs) | BASE-01..03 | Only the phase agent holds the Supabase MCP and the founder's signed-in browser | Plan 03 Task 1, the `checkpoint:human-action` task, taken by the phase agent |
| Check 7's hits | safety | A digit run or label can be benign | The verifier reads every hit |

---

## Validation Sign-Off

- [ ] All tasks have `<automated>` verify or Wave 0 dependencies
- [ ] Sampling continuity: no 3 consecutive tasks without automated verify
- [ ] Wave 0 covers all MISSING references
- [ ] No watch-mode flags
- [ ] Feedback latency < 10s
- [ ] `nyquist_compliant: true` set in frontmatter

**Approval:** pending
