---
phase: 294-keyremoval
plan: 12
subsystem: api
tags: [nextjs, supabase, api-keys, tombstone, mt5, gdpr, parity, vitest]
status: complete

requires:
  - phase: 294-keyremoval
    provides: "PR1 (#1563): api_keys tombstone columns and CHECKs; plan 03's PARITY-TABLE; plan 09's deleted_at in the user-scoped column list"
provides:
  - "rotate-secret answers 409 for a deleted key before the limiter, the broker probe and any write; the shared persist write filters deleted_at IS NULL"
  - "ApiKeyManager does not list a deleted key, offer it in Change key, or treat it as the sync subject"
  - "src/__tests__/key-feeds-sql-parity.test.ts: GET /api/keys/feeds pinned to the SQL gate's PARITY-TABLE"
  - "doc comment beside API_KEYS_REDACTED_COLUMNS naming deleted_at and reconnected_at"
affects: [294-13, 294-14, 294-15]

actuals:
  tokens: 3952
  tasks: 3
  commits: 3
plan_head_before: 4b219319d8ded510228ec8bc276db81ddebfd3e6
plan_head_after: 529215b3b5e6ffe0974a33e3d5b7b8d49b28f731
commits: 3

key-files:
  created:
    - src/__tests__/key-feeds-sql-parity.test.ts
  modified:
    - src/app/api/keys/[id]/rotate-secret/route.ts
    - src/app/api/keys/[id]/rotate-secret/route.test.ts
    - src/lib/api/rotate-key-secret.ts
    - src/lib/api/rotate-key-secret.test.ts
    - src/app/api/strategies/create-with-key/route.test.ts
    - src/lib/dialog-envelope.invariant.test.ts
    - src/components/strategy/ApiKeyManager.tsx
    - src/components/strategy/ApiKeyManager.test.tsx
    - src/lib/gdpr-export-manifest.ts

key-decisions:
  - "The rotate-secret tombstone refusal is 409 with the already-rostered DASHBOARD_ROW_STALE, not a new KEY_DELETED code: a code UpdateMt5SecretDialog does not roster renders UNKNOWN, which says the action may have taken effect."
  - "ApiKeyManager filters deleted_at on the read result, not in the query, so disconnected keys and the existing client mocks are unaffected."

requirements-completed: ["KEY-02", "KEY-03"]

coverage:
  - id: D1
    description: "No request to rotate a password writes credentials onto a deleted key"
    requirement: "KEY-02"
    verification:
      - kind: unit
        ref: "src/app/api/keys/[id]/rotate-secret/route.test.ts#answers 409 for a deleted (tombstoned) key BEFORE any rate limit, seam call or write"
        status: pass
      - kind: unit
        ref: "src/lib/api/rotate-key-secret.test.ts#never matches a deleted key"
        status: pass
    human_judgment: false
  - id: D2
    description: "A manager's key card does not list a deleted key and still lists a disconnected one"
    requirement: "KEY-02"
    verification:
      - kind: unit
        ref: "src/components/strategy/ApiKeyManager.test.tsx#294 a deleted key is not listed"
        status: pass
    human_judgment: false
  - id: D3
    description: "The feeds route and the SQL delete refusal answer the same question"
    requirement: "KEY-03"
    verification:
      - kind: unit
        ref: "src/__tests__/key-feeds-sql-parity.test.ts#lists a feed for a key exactly where the table says it is linked"
        status: pass
    human_judgment: false

duration: 27min
completed: 2026-12-21
---

# Phase 294 Plan 12: the app stops treating a tombstone as a live key Summary

**rotate-secret refuses a deleted key before the broker probe, the manager key list hides it, and the feeds route is pinned to the 13 rows the SQL delete refusal runs.**

## Tasks

| Task | Commit | What |
| ---- | ------ | ---- |
| 1 | `cbbd95f28` | tombstone 409 in rotate-secret, `deleted_at IS NULL` on the persist write |
| 2 | `6395ea059` | deleted keys dropped from `ApiKeyManager`; GDPR comment |
| 3 | `529215b3b` | feeds route parity test |

## Proofs (RED first)

**Task 1**, tests added before the code change:

```
AssertionError: expected [ [], [] ] to deeply equal [ [ [ 'deleted_at', null ] ], …(1) ]
AssertionError: expected 200 to be 409 // Object.is equality
      Tests  2 failed | 72 passed (74)
```

After the change one census failed by design (a new coded arm), and the literal moved in the same commit:

```
AssertionError: UpdateMt5SecretDialog: keys/[id]/rotate-secret now has 13 coded rejection sites, not 12.
      Tests  1 failed | 368 passed (369)
```

then `Test Files 8 passed (8)`, `Tests 369 passed (369)`.

**Task 2**, tests added before the code change:

```
× renders a card for the live and the disconnected key, none for the deleted one
× does not offer the deleted key in Change key…
      Tests  2 failed | 142 skipped (144)
```

After: `Tests 178 passed (178)` over `ApiKeyManager.test.tsx` and `ApiKeyManager.poll.test.tsx`.

The "disconnected key is still listed" half passes on the old code, so the filter was neutered to `!k.disconnected_at` (byte backup outside the tree):

```
TestingLibraryElementError: Unable to find an element with the text: Parked key.
TestingLibraryElementError: Unable to find role="button" and name "Change key…"
      Tests  2 failed | 142 skipped (144)
```

Restored, `cmp` identical.

**Task 3**, neuter of `src/app/api/keys/feeds/route.ts` (the `strategy_keys` read):

```
-    .select("api_key_id, strategy_id, strategies ( name, status, user_id )")
-    .in("api_key_id", ids);
+    .select("api_key_id, strategy_id, strategies!inner ( name, status, user_id )")
+    .in("api_key_id", ids)
+    .eq("strategies.status", "published");
```

```
member_draft: the table says linked=true, the route answered false
member_pending_review: the table says linked=true, the route answered false
member_archived: the table says linked=true, the route answered false
member_private: the table says linked=true, the route answered false
      Tests  1 failed | 3 passed (4)
```

Restored (`cmp: identical`), then `Tests 4 passed (4)`. Parsed row count: 13.

The three parser fail-loud cases had only ever passed, so `parseParityTable` was neutered to return early in the test file (byte backup outside the tree):

```
× a structurally valid block with the wrong row count fails
× a missing BEGIN marker, a missing END marker and a doubled marker each fail
× a line that does not parse, and a duplicated case id, fail
      Tests  3 failed | 1 passed (4)
```

Restored, `cmp: identical`.

## GDPR

Files run by `npx vitest run gdpr-export`: `src/__tests__/gdpr-export.test.ts`, `gdpr-export-route.test.ts`, `gdpr-export-schema.test.ts`, `gdpr-export-redaction.test.ts`, `gdpr-export-coverage-hook.test.ts`, `src/lib/__tests__/gdpr-export-per-key-dailies.test.ts`, `scripts/check-gdpr-export-coverage.test.ts`: `Tests 207 passed | 1 skipped (208)`. The skipped case needs a live database and was not run.

The manifest diff is comment lines only:

```diff
+ * Phase 294 KEYREMOVAL: `deleted_at` and `reconnected_at` are exported by
+ * design (they are timestamps, not secrets). A deleted key's row is kept as
+ * a tombstone whose five ciphertext columns are NULL; they are still
+ * redacted, so the export carries none of those keys for it either.
+ *
```

## Verify results

**Ran locally, green:**

- Each task's own tests, before its commit: the Task 1 set above (369), the two `ApiKeyManager` files (178), the seven GDPR files (207, 1 skipped), the parity file (4).
- On the final code, one run with `--maxWorkers=2` under the machine's heavy-command lock of the six test files this plan touched (`rotate-secret/route.test.ts`, `rotate-key-secret.test.ts`, `create-with-key/route.test.ts`, `dialog-envelope.invariant.test.ts`, `ApiKeyManager.test.tsx`, `key-feeds-sql-parity.test.ts`): `Test Files 6 passed (6)`, `Tests 498 passed (498)`.
- `npm run typecheck` exit 0 and eslint on the ten changed files exit 0, at `529215b3b`.
- Acceptance greps: `deleted_at` in `rotate-secret/route.ts` prints 3; `PARITY-TABLE BEGIN` in the parity test prints 2.

The Task 1 tracer verify passed before its commit and was not re-run separately before Task 2; the same two files passed again in the final run.

**Census run, not all green locally.** A run of 71 census and related test files at load average above 100 ended `Test Files 4 failed | 67 passed (71)`, `Tests 4 failed | 3957 passed | 8 skipped`. All four failures were test timeouts. Each file rerun alone, still under load:

| File | Alone |
| ---- | ----- |
| `display-sign-single-source.test.ts` | 25 passed, 1 timed out (R7, 30 s) |
| `lint-sql-gates.test.ts` | 69 passed, 5 failed, timeouts |
| `mutation-annotation-parser.test.ts` | 106 passed, 2 timed out |
| `mutation-runner-floors.test.ts` | 131 passed, 2 failed, timeouts |

A further run with raised timeouts (in byte-backed copies, restored and `cmp` identical, never committed) was stopped with SIGTERM to relieve the machine and gave no verdict.

**Left to CI on the PR:** those four files and the full suite. The last three read `supabase/`, `scripts/` or CI config, none of which this plan changes. `display-sign-single-source` R7 scans `src/`, including the changed files, and has not completed locally. A grep of the added non-test lines finds no zero comparison, which is what R7 counts, but that is not the test.

## Deviations from Plan

**1. [Rule 1 - Bug] The 409 carries `DASHBOARD_ROW_STALE`, not the plan's example `KEY_DELETED`.** The dialog maps only rostered codes and renders `UNKNOWN` for the rest, whose copy ("we cannot tell you ... whether your last action took effect") is false for a refusal made before any write. A new rostered code would need new user copy, which the plan does not ask for. The body's `error` says the key was deleted and its credentials removed; the dialog shows the rostered "This page is out of date." copy. A client cannot tell a deleted key from a stale row by the code alone, only by the 409.

**2. [Rule 3 - Blocking] Two files outside `files_modified`.** `src/lib/dialog-envelope.invariant.test.ts` (emitter-site literal 12 to 13) and `src/app/api/strategies/create-with-key/route.test.ts` (its admin update double needed `.is`, because that route's MT5 same-account arm calls the shared write). Committed in `cbbd95f28`.

**Total deviations:** 2. No scope was added.

PR-2: #1569

## Open, not fixed here

- **A deleted MT5 key can still show "Update password" on Profile → Exchanges.** `AllocatorExchangeManager` builds `disconnectedKeys` from `disconnected_at` only, and its MT5 rows offer that button. Plan 15 removes Reconnect and Sync now from tombstone rows but does not mention Update password (measured: no match for it in 294-15-PLAN.md). The dialog now always answers 409 for such a row, so nothing is written, but the button should not be there. No plan owns it.

## Notes

- The dispatch names branch `phase-294-p12`, which the executor's generic per-agent branch allow-list does not match. The commits were made there after checking the branch name each time.
- No STATE.md, ROADMAP.md or REQUIREMENTS.md handler was run.
- No MT5 figure moves (P-12). No database was read or written.
- Not run: any SQL gate, e2e, the live-database test cases, `npm run build`.

## Known Stubs

None.

## Self-Check: PASSED

- `src/__tests__/key-feeds-sql-parity.test.ts` exists.
- `cbbd95f28`, `6395ea059` and `529215b3b` are ancestors of HEAD.
- `git diff --name-only 4b219319d 529215b3b` lists the ten files named above.
