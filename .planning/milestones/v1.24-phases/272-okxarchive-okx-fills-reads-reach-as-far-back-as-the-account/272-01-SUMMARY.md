---
phase: 272-okxarchive-okx-fills-reads-reach-as-far-back-as-the-account
plan: 01
subsystem: analytics-service / okx archive fills chain
tags: [okx, cooldown, VROB-02, proof-01]
requires: []
provides:
  - "an exhausted link_expired fills_apply job starts the account's 14-day chain cooldown"
affects: [272-02]
key-files:
  modified:
    - analytics-service/services/okx_archive_fills_chain.py
    - analytics-service/tests/test_okx_archive_fills_chain.py
    - docs/runbooks/okxarchivefills-backfill.md
key-decisions:
  - "link_expired leaves _UNANSWERED_STOP_CLASSES; TRANSIENT_STOP_CLASSES in okx_archive_job.py is untouched, so the job still retries a dead link"
requirements: [VROB-02]
status: complete
commits: 2
plan_head_before: a24d461a734dd4bf29033a2e54053c60d675bebb
plan_head_after: f97b8d1112d7904f6c4455b0107ebd57c6925326
actuals:
  tokens: 6000
  tasks: 2
  commits: 2
---

# Phase 272 Plan 01: link_expired starts the chain cooldown Summary

An exhausted `link_expired` archive fills read now holds the OKX account's 14-day chain cooldown, so the next OKX sync no longer re-chains a fresh read that could spend up to eight archive applies again; the job still retries a dead link.

## Commits

| Task | Commit | Subject |
|------|--------|---------|
| 1 (tracer) | fe050895d | fix(272-01): an exhausted link_expired archive fills read starts the 14-day chain cooldown |
| 2 | f97b8d111 | docs(272-01): runbook names the VROB-02 exception to the chain cooldown |

(`commits: 2` above is the measured count of production commits, `git rev-list --count` from the recorded base; this SUMMARY is committed after it.) Neither commit touches `analytics-service/services/okx_archive_job.py` or `analytics-service/services/okx_archive_fills.py`.

## What changed

- `_UNANSWERED_STOP_CLASSES` lost its `link_expired` member (five members left). The comment above it and the module docstring's cooldown bullet say why an exhausted dead link counts.
- `test_cooldown_rules`: the comprehension over exhausted transient classes now has four members; `link_expired` is its own param `exhausted_link_expired_holds_the_cooldown` expecting `cooldown`.
- `test_cooldown_unanswered_classes_bind_the_job_sets` asserts `(transient - {"link_expired"}) | {"invalid_input"}` and `"link_expired" in okx_archive_job.TRANSIENT_STOP_CLASSES`.
- Runbook sections 2, 7 and 9 name the VROB-02 exception, including that the chain reads the class only, so a `cause=network` exhausted `link_expired` also starts the cooldown (plan-check I-2).

## PROOF-01 transcripts

### R1 - RED on the unmodified chain module (new param added, chain module untouched)

Command (from `analytics-service`):
`.venv/bin/python -m pytest tests/test_okx_archive_fills_chain.py -q -p no:cacheprovider -k exhausted_link_expired`

```
FAILED tests/test_okx_archive_fills_chain.py::TestCooldown::test_cooldown_rules[exhausted_link_expired_holds_the_cooldown]
1 failed, 38 deselected in 6.16s
E       AssertionError: assert 'enqueued' == 'cooldown'
E         - cooldown
E         + enqueued
```

### R2 - RED on a neutered copy, restored with cp, cmp clean, GREEN

Byte backup: `okx_archive_fills_chain.py.bak` in the session scratchpad `272-p01/` (outside the repo), copied before the neuter.

Neuter edit: in `_UNANSWERED_STOP_CLASSES`, re-added the member (inserted `        "link_expired",` between `"invalid_input",` and `"live_fetch_failed",`).

Command: `.venv/bin/python -m pytest tests/test_okx_archive_fills_chain.py -q -p no:cacheprovider -k "exhausted_link_expired or bind_the_job_sets"`

RED:
```
FAILED tests/test_okx_archive_fills_chain.py::TestCooldown::test_cooldown_rules[exhausted_link_expired_holds_the_cooldown]
FAILED tests/test_okx_archive_fills_chain.py::TestCooldownClassBinding::test_cooldown_unanswered_classes_bind_the_job_sets
2 failed, 37 deselected in 4.95s
```

Restore: `cp <backup> services/okx_archive_fills_chain.py`, then `cmp <backup> services/okx_archive_fills_chain.py` printed nothing, `cmp_exit=0`.

GREEN (full file, command `.venv/bin/python -m pytest tests/test_okx_archive_fills_chain.py -q -p no:cacheprovider`):
```
39 passed in 5.11s
```

## Verification

- `tests/test_okx_archive_fills_chain.py`: 39 passed. `-k cooldown`: 18 passed.
- Assertion command (`link_expired` not in the chain set, in the job's `TRANSIENT_STOP_CLASSES`): exit 0.
- CI's strict mypy (`mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py`): `Success: no issues found in 151 source files`.
- Same command with `tests/test_okx_archive_fills_chain.py` appended: 2 errors, both `"object" has no attribute "start"/"stop"` at lines 346 and 351 (the `patches` start/stop loop in the sync-job helper). Pre-existing, in code this plan did not touch, and test files are not in CI's mypy command. Not fixed (scope boundary).
- Acceptance greps: `exhausted_link_expired_holds_the_cooldown` present; `transient - {"link_expired"}` count 1; runbook `VROB-02` count 4, `cause=network` count 1; runbook diff has no `SELECT`/`FROM`/`WHERE` on changed lines.

## Deviations from Plan

None - plan executed as written. (Process note: the isolation guard refused compound shell commands, so steps were split into plain commands; no effect on content.)

## Known Stubs

None.

## Threat Flags

None. T-272-01 mitigated (arm plus R1/R2), T-272-02 mitigated (binding test asserts the exact set difference and that the job still retries `link_expired`).

## For the orchestrator's ship entry

- CHANGELOG theme (`### Fixed`): an exhausted `link_expired` archive fills read now starts the chain's 14-day cooldown, so the next OKX sync no longer re-chains a read that spends archive applies again. The job still retries a dead link; the other four transient classes and `invalid_input` still re-chain.
- TODOS entry this closes, for the orchestrator to delete: `259-LINK-EXPIRED-NO-COOLDOWN`.
- Not edited by the executor: `CHANGELOG.md`, `VERSION`, `package.json`, `TODOS.md`, `STATE.md`, `ROADMAP.md`.

## Self-Check: PASSED

- Files: the chain module, its test file and the runbook exist and carry the edits (greps above).
- Commits: fe050895d and f97b8d111 are ancestors of HEAD.
