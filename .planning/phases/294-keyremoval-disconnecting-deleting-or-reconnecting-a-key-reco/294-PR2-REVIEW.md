---
phase: 294-keyremoval-disconnecting-deleting-or-reconnecting-a-key-reco
scope: PR2 (app backend), git diff origin/main...4280dcada -- . ':!.planning' (26 files)
head: 4280dcada
reviewed: 2026-12-21T22:47:56Z
depth: standard
files_reviewed: 26
files_reviewed_list:
  - analytics-service/services/allocator_equity_derive.py
  - analytics-service/services/job_worker.py
  - analytics-service/tests/test_derive_allocator_equity_job.py
  - src/__tests__/api-key-runtime-guard.test.ts
  - src/__tests__/computed-at-reader-census.test.ts
  - src/__tests__/key-feeds-sql-parity.test.ts
  - src/__tests__/recompute-schedule-pin.test.ts
  - src/app/api/keys/[id]/rotate-secret/route.test.ts
  - src/app/api/keys/[id]/rotate-secret/route.ts
  - src/app/api/strategies/create-with-key/route.test.ts
  - src/components/strategy/ApiKeyManager.test.tsx
  - src/components/strategy/ApiKeyManager.tsx
  - src/lib/api/rotate-key-secret.test.ts
  - src/lib/api/rotate-key-secret.ts
  - src/lib/constants.ts
  - src/lib/database.types.ts
  - src/lib/dialog-envelope.invariant.test.ts
  - src/lib/gdpr-export-manifest.ts
  - src/lib/queries.my-allocation.test.ts
  - src/lib/queries.ts
  - src/lib/recompute-schedule.test.ts
  - src/lib/recompute-schedule.ts
  - src/lib/recompute-state.test.ts
  - src/lib/recompute-state.ts
  - src/lib/sec-005-api-keys-projection.test.ts
  - src/lib/types.ts
findings:
  critical: 0
  high: 0
  medium: 1
  warning: 1
  low: 4
  info: 1
  total: 6
  necessity: 0
status: issues_found
---

# Phase 294 PR-2 (app backend): Code Review

## Summary

One MEDIUM, user-facing. No CRITICAL or HIGH. Four LOW and one INFO are recorded only.

The worker's re-read runs before all eight refusal saves and the curve save. It recomposes at most once and ends transient on a second change. A failed re-read saves nothing. No route found writes a credential onto a tombstone, and the database CHECK would refuse one.

`necessity` was assessed: no finding.

## Warnings

### WR-01 (MEDIUM, user-facing): a book with no live key left gets a "recomputing" line that never ends and promises a daily run that will not include it

**File:** `src/lib/recompute-state.ts:182-214` (`buildRecomputeNotes`), consumed at `src/lib/queries.ts:6227-6235`

**Issue:** Every line carries `nextRunDay`, the day the daily recompute "computes them again" (UI-SPEC S8.4). The daily job, `enqueue_derive_broker_dailies_for_allocator_keys`, loops only over keys with `is_active = TRUE AND sync_status IS DISTINCT FROM 'revoked' AND disconnected_at IS NULL`. The compose is enqueued only by those derives' epilogues. A book with no such key is never recomposed by the daily run, so the promise is false.

**Failing scenario:**

1. A user has one key, connected through the strategy wizard, and at least one nightly has run. The key has history and the book has an `equity_curve` row.
2. The user discards the draft. `DELETE /api/strategies/draft/[id]` calls `delete_api_key_if_unreferenced`, which tombstones a key with history and enqueues no compose (migration `20261221120000`, comment at :1017).
3. The recorded reason is that "the 00:40 UTC recompute reads the departure". No live key is left, so that recompute never runs for this user.
4. The curve keeps showing the deleted key as live, and the note stays pending with a date that moves forward every day.

I ran the real `buildRecomputeNotes` on this state. With a curve from 2026-12-01 and a delete later that day, it returns `state: "pending"` with `nextRunDay: "2026-12-03"` on 12-02, and still `pending` with `nextRunDay: "2026-12-22"` on 12-21.

Three other paths reach the same state:

- the abandoned-draft cron sweep, which also enqueues nothing;
- a last live key disconnected before PR-1, when `disconnect_allocator_api_key` enqueued nothing;
- a removal of the last live key whose compose ends `failed_final`, or lands in the accepted [C1] window. [C1] accepts waiting for the next run, but here there is no next run.

The missing enqueue in the draft sweep was recorded as LOW in PR-1 (WR-04), on the assumption that the 00:40 run repairs it. That assumption fails for a book with no live key, and PR-2 now turns it into a statement to the user.

**Fix:** two small changes.

1. In the draft DELETE route, when the RPC answers above 0, enqueue `derive_allocator_equity` for the caller through the service client. `afterSlotSwap` in `src/lib/venue-identity.ts` already does this.
2. In `buildRecomputeNotes`, set `nextRunDay` to `null` when no key passes `isPerKeyDailiesEligibleKey`, so PR-3 cannot render the promise. `RecomputeKey` then needs `is_active` and `sync_status`, which `apiKeys` already carries. PR-3 needs a sentence for the null case.

Change 1 does not cover the cron sweep or books already in this state. Those need a one-off enqueue, or the change in the sweep itself.

**Not verified:** whether any PROD book is in this state today (no database was read).

## Low (recorded, not for fixing)

- **L1. A reconnect line can clear before the figures include the reconnect** (`recompute-state.ts:190-193`). The rule needs `watermark >= reconnected_at` and a newer `key_inputs` row. If another change makes a compose run between the reconnect and the end of the key's derive, both hold as soon as the derive writes its inputs, before the compose that reads them. The gap is normally one worker tick. If that compose ends `failed_final`, no failed line shows either (confirmed by running the function: `[]`). This is the literal [C3] rule, so changing it is a decision. Comparing the curve's `computed_at` with the inputs' time is not a fix: every nightly would flash the line again for any key ever reconnected.
- **L2. `error` to `revoked` during a compose is not seen** (`job_worker.py:21116`). `_lifecycle_state` collapses the three not-working statuses into one flag, but `eligible_key_predicate` treats only `revoked` as departed. The saved curve then counts the key as live until the next compose. A revocation just after a compose has the same effect today.
- **L3. First-ever removal inside the [C1] window.** The payload has no watermark, so the legacy rule clears the line on `computed_at`. Already recorded in 294-11-SUMMARY.md.
- **L4. "Failed" can show while a reconnected key's derive is still running** (`recompute-state.ts:196-202`). A compose that ends `failed_final` after the reconnect marks the line failed, although the derive will enqueue a new one.

## Info

- **I1.** `AllocatorExchangeManager.tsx:1990` still offers "Update password" on a deleted MT5 key. The route now answers 409, so nothing is written. 294-12-SUMMARY.md records it and no plan owns it.

## Checked, no finding

- **Timestamps.** PostgREST's `+00:00` form, trimmed fraction digits and Python's `isoformat()` output all parse in `writtenAtMicros` and compare to the microsecond. The worker image is Python 3.12, whose `fromisoformat` accepts them.
- **Legacy payloads.** They fall back to `computed_at`, as [C3] says.
- **Other `api_keys` readers.** Because a tombstone is also disconnected and inactive, filters on either column exclude it. Checked: the key-reuse and rotate legs of `create-with-key`, `readLiveSameLoginKeys`, `deriveStrategylessKeys`, `cron_sync`, the holder look-up in `account_identity.py`, the OKX archive jobs. A deleted key's holdings rows staying in current holdings is Phase 292 (EXPO-04).
- **Credential writes.** `persistRotatedMt5Secret` filters `deleted_at IS NULL` on both attempts. `decrypt_credentials` raises a permanent error on a wiped row.
- **Status read scope.** `allocator_equity_derived` has an owner-only SELECT policy for `authenticated`, and the RPC uses `auth.uid()`.
- **Tests.** The refusal cases cover each `_persist_refusal` call and assert nothing is saved before the last re-read. The parity test's fake client applies the route's filters, so a narrowed route goes red. No test covers a book with no live key, which is WR-01.

## Not run

No vitest, pytest, mypy, tsc or eslint run, because of the machine-load rule. One script called `buildRecomputeNotes` directly. The summaries' green results were read, not reproduced.

---

_Reviewer: Claude (gsd-code-reviewer)_

---

## Silent-failure pass (round 1, same head)

0 CRITICAL, 0 HIGH, 2 MEDIUM, 4 LOW. M1 is WR-01 above. **M2 (MEDIUM, user-facing):** a reconnected key that later goes
`revoked` kept its recompute line indefinitely, because its `key_inputs` row can never become newer than `reconnected_at`.
LOW, recorded only: the reconnect line can clear one compose early (L1); a first-ever change in the [C1] window (L3);
`error` to `revoked` during a compose is not seen (L2); a delete during the MT5 rotate probe answers write-indeterminate.

## Fix round 1

| Finding | Fix | Proof |
|---|---|---|
| WR-01 / M1 | `recomposeSweptBooks` queues a compose for each book a draft sweep tombstoned a key in, from both callers (the draft DELETE route and the cleanup cron route); `nextRunDay` is null when no key is eligible for the daily derive | neutered in each route and in the rule: the named case RED, restored (`cmp`), GREEN |
| M2 | the `key_inputs` condition applies only to a key still eligible for the daily derive | neutered: "a key revoked after its reconnect ..." RED, restored, GREEN |

Five touched test files: 324 passed; tsc exit 0. No migration was needed: both sweep callers are routes.
