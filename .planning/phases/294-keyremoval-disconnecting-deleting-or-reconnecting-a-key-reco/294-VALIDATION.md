---
phase: "294"
slug: "keyremoval-disconnecting-deleting-or-reconnecting-a-key-reco"
status: draft
nyquist_compliant: false
wave_0_complete: false
created: "2026-12-20"
---

# Phase 294 — Validation Strategy

> Per-phase validation contract for feedback sampling during execution. Seeded from `294-RESEARCH.md` § Validation Architecture; the plans own the final arm names.

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | vitest; pytest (run from `analytics-service/` only) with mypy strict; SQL gate files under `supabase/tests` (local-stack lane `sql-tests`, pg-lane mutation runner) |
| **Config file** | `vitest.config.ts`, `analytics-service/pyproject.toml`, `scripts/mutation-runner/run.mjs`, `scripts/mutation-floors.mjs` |
| **Quick run command** | `npx vitest run <file>` / `cd analytics-service && pytest <file> -x` / `node scripts/mutation-runner/run.mjs --file supabase/tests/<gate>.sql` |
| **Full suite command** | `npm run lint && npm run typecheck && npm test`; `cd analytics-service && pytest -q && mypy`; `node scripts/mutation-runner/run.mjs` |
| **Estimated runtime** | quick ~60 s; full mutation run ~9 min |

---

## Sampling Rate

- **After every task commit:** the narrowed runner for the touched SQL gate, or the single vitest/pytest file
- **After every plan wave:** lint, typecheck, `npm test`, pytest + mypy, `npm run schema:functions:check`
- **Before `/gsd-verify-work`:** a FULL mutation run on the final SQL bytes, CI green bound to the head SHA with the expected check count
- **Max feedback latency:** 120 seconds for the quick runs

---

## Per-Task Verification Map

### Phase Requirements → Test Map
| Req | Behaviour | Test type | Automated command | File exists? |
|-----|-----------|-----------|-------------------|--------------|
| KEY-01 | disconnect and delete enqueue exactly one in-flight `derive_allocator_equity` in the same transaction; fold into pending/running with no 55006; sole `failed_retry` promoted, no twin; queue race retried once then named error and the action rolled back | SQL gate (arms KR-fresh, KR-fold-pending, KR-fold-running, KR-failed-retry-reuse, KR-failed-retry-beside-pending, KR-race-once, KR-race-twice) | `node scripts/mutation-runner/run.mjs --file supabase/tests/test_key_lifecycle.sql` | no, Wave 0 |
| KEY-01 | reconnect enqueues `derive_broker_dailies` (api_key scope) | SQL gate (KR-reconnect-key-scope) | same | no, Wave 0 |
| KEY-01 | no trigger enqueues; a worker `sync_status` write enqueues nothing | SQL gate (KR-no-trigger) | same | no, Wave 0 |
| KEY-01 | worker re-reads lifecycle columns before every save, including refusal exits; a sibling `sync_status` churn does not recompose | pytest | `cd analytics-service && pytest tests/test_derive_allocator_equity_job.py -x -k lifecycle` | extend `:1618` |
| KEY-01 | the note's state, watermark and schedule constant | vitest | `npx vitest run src/lib/recompute-schedule.test.ts "src/app/(dashboard)/allocations/components/RecomputeNote.test.tsx"` | no, Wave 0 (PR2/PR3) |
| KEY-01 | schedule constant equals the prober manifest | vitest | `npx vitest run src/__tests__/recompute-schedule-pin.test.ts` | no, Wave 0 (PR2) |
| KEY-02 | tombstone shape (5 credential columns NULL, `deleted_at` set, `is_active` false, `disconnected_at` set, identity columns kept) | SQL gate (KD-tombstone-shape) | run runner `--file` | no, Wave 0 |
| KEY-02 | history kept: `csv_daily_returns`, `api_key_nav_marks`, `key_inputs`, holdings rows all still there; no last-key wipe | SQL gate (KD-history-kept, KD-no-last-key-wipe) | same | no, Wave 0 |
| KEY-02 | CHECKs refuse a revived tombstone (`is_active` true, `disconnected_at` NULL, credentials written) | SQL gate (KD-check-*, three arms, each `sql` twin drops its constraint) | same | no, Wave 0 |
| KEY-02 | reconnect of a tombstone raises `KEY_DELETED`; disconnect returns false; `set_departed_key_history_inclusion` works on a tombstone | SQL gate (KD-reconnect-refused, KD-disconnect-noop, KD-history-switch) | same | no, Wave 0 |
| KEY-02 | the include argument is applied in the same transaction; invalid raises 22023 | SQL gate (KD-include-arg) | same | no, Wave 0 |
| KEY-02 | account erasure still removes a tombstone and its holdings, history and marks (real `sanitize_user` and `auth.users` paths) | SQL gate (KD-erasure) | same | no, Wave 0 |
| KEY-02 | tombstone readers: `departed-history` treats a tombstone as departed, key list shows the Deleted row, manager list hides it, rotate-secret refuses | vitest | `npx vitest run src/lib/departed-history.test.ts src/components/exchanges/AllocatorExchangeManager.test.tsx` | extend |
| KEY-03 | delete of a key linked via `strategies.api_key_id` or any `strategy_keys` row (any strategy status) raises 23503 `KEY_LINKED_TO_STRATEGY`, row untouched, for allocator, both and manager callers; disconnect still works | SQL gate (KD-linked-single, KD-linked-composite, KD-linked-all-roles) | same | no, Wave 0 |
| KEY-03 | linking a tombstone is refused by BOTH triggers; unrelated UPDATE of an existing `strategy_keys` row is not newly refused | SQL gate (KD-link-tombstone-strategies, KD-link-tombstone-strategy-keys, KD-link-unrelated-update) | same | no, Wave 0 |
| KEY-03 | SQL predicate equals `/api/keys/feeds` | vitest + live lane | `npx vitest run src/__tests__/key-feeds-sql-parity.test.ts` | no, Wave 0 (PR2) |
| KEY-03 | dialog hides `Delete key`, shows the three S8.3 forms, amber `role="alert"` on a server refusal | vitest | `npx vitest run src/components/exchanges/AllocatorExchangeManager.test.tsx` | extend (PR3) |

**RED/GREEN protocol (PROOF-01 / V-2) for every gate arm and every vitest/pytest pin:** (1) `cp` the file under test to a byte backup; (2) neuter or revert the production line the arm protects (named in its `RED-UNDER:` prose; for SQL arms the `RED-UNDER-M` edit is applied by the runner itself); (3) see RED with the NAMED arm as the FIRST failure; (4) restore from the backup with `cp` and prove `cmp` equal; (5) see GREEN. Never `git checkout`, `restore` or `stash` over uncommitted work. The removed UI literals each get a test that goes RED on the literal before it is removed (Rule 9).

### Sampling Rate
- **Per task commit:** the narrowed runner for the touched SQL gate, or the single vitest/pytest file.
- **Per wave merge:** `npm run lint`, `npm run typecheck`, `npm test`, `cd analytics-service && pytest -q && mypy`, `npm run schema:functions:check`, `node scripts/baseline-content-drift-check.mjs`.
- **Phase gate:** a FULL `node scripts/mutation-runner/run.mjs` on a clean tree at the final SQL bytes (its measured arm and file counts raise the floors), the full CI aggregate green and BOUND TO THE HEAD SHA with the expected check count, and migration-reviewer and rls-policy-auditor clean before PR1 merges.

### Wave 0 Gaps
- [ ] `supabase/tests/test_key_lifecycle.sql` (and a second file if arms exceed one file's readability) with `RED-UNDER-SETUP`, sentinel `ALL N ARMS EXECUTED`; covers KEY-01..03.
- [ ] Re-base the five existing SQL gate files and the four `src/__tests__` files listed in Q11, twins re-pointed in the same commit.
- [ ] `analytics-service/tests/test_derive_allocator_equity_job.py`: lifecycle-recheck arms.
- [ ] `src/lib/recompute-schedule.ts` + pin test; `src/__tests__/key-feeds-sql-parity.test.ts`; `RecomputeNote` and its tests.
- [ ] Census edits: `ci.yml` anti-skip table, `mutation-floors.mjs`, `NAME_SET_RATCHET`, `COMPARED_FLOOR`, `mutation-runner-floors.test.ts`.
- [ ] No framework install needed.

*Status per task is filled by the executors; each row's PROOF-01 RED and GREEN lines are recorded verbatim in the plan SUMMARY.*

---

## Manual-Only Verifications

| Behavior | Requirement | Why Manual | Test Instructions |
|----------|-------------|------------|-------------------|
| The PROD apply of the migration and the pending note on a real removal | KEY-01, KEY-02 | needs the PROD apply and the founder's signed-in browser | after PR1 applies and PR2/PR3 deploy: disconnect a test key, read the note on Profile → Exchanges and My allocation, watch it clear after the compose |

---

## Validation Sign-Off

- [ ] All tasks have `<automated>` verify or Wave 0 dependencies
- [ ] Sampling continuity: no 3 consecutive tasks without automated verify
- [ ] Wave 0 covers all MISSING references
- [ ] No watch-mode flags
- [ ] Feedback latency < 120s
- [ ] `nyquist_compliant: true` set in frontmatter

**Approval:** pending
