---
phase: 297-dollarread
plan: 11
subsystem: signed-in dollar-figure readers (PR-2, part 6: the closing proof and the pre-open checks)
tags: [dollar-figures, live-probe, simulated-revoke, corpus-diff, pre-open]
requires:
  - phase: 297-05
    provides: "PROD-READING-PR1 line (PR-1 live on PROD; merged as 2b326b45d)"
  - phase: 297-06..297-10
    provides: "the readers, the live probe arms (a)-(e), the census"
provides:
  - "src/lib/authenticated-dollar-live-probe.test.ts arms (f) owner own draft through the gated read, (g) owner edit round trip with the form's update shape, (h) My Strategies, edit and compare selects readable"
  - "the simulated PR-3 grant readings: every live-probe arm green, ledger equal, corpus red only in the three files PR-3 rewrites"
  - "the 'ready to open' block for PR-2"
affects: [297-12, 297-13, 297-15, 297-16]
tech-stack:
  added: []
  patterns: ["a scratch (never committed) PR-3-shaped grant applied by hand on the throwaway lane, proven to bite before any reader is judged"]
key-files:
  created: []
  modified:
    - src/lib/authenticated-dollar-live-probe.test.ts
key-decisions:
  - "No merge of origin/main in Task 3: origin/main (6b01b90c9) is already an ancestor of HEAD, so there was nothing to merge"
status: complete
completed: 2026-12-20
commits: 1
plan_head_before: db0394a55422d294ebf05a13a7a525ba24d30277
plan_head_after: e64b307a7f2c55e2eaa1262916d7e6c56dcc0364
actuals:
  tokens: 4000
  tasks: 3
  commits: 1
---

# Phase 297 Plan 11: PR-2 is shown sufficient for PR-3's grants Summary

**Under the PR-3 grant shape applied by hand on a real PostgREST lane, every signed-in reader PR-2 ships still answers (36 of 36 authenticated and anonymous probe arms green, the live-DB ledger equal at 0/0), and the SQL corpus goes red in exactly the three gate files PR-3 rewrites, each at its named arm. PR-2 is readers-only and ready to open.**

## Commits

- `e64b307a7` Task 1 (tracer): live probe arms (f), (g), (h)
- Tasks 2 and 3 change no file; their readings are below. (The plan's `commits:` is measured: one task commit before this SUMMARY.)

## Task 1: the owner arms (tracer)

Lane booted (`up complete`, `replay complete: 0 migration(s) applied on top of the dump`: the dump now carries PR-1's function, `acl-fidelity ... functions=155 drift=0 verdict OK`). Arms added after (e), labels (f), (g), (h) (re-checked free on the merged file):

- (f) the owner's `readViewerAum` over its own draft holds the seeded draft figure (owner arm, any status);
- (g) the owner runs `.update(payload).eq("id", <draft>)` with StrategyForm's edit payload and NO `.select()`; no error; the gated read then holds the new figure; the seeded figure is restored by the service role in a `finally`, so arm order never matters;
- (h) the My Strategies select, the edit page select (both built from `STRATEGY_PUBLIC_COLUMNS` and the exported analytics column constants exactly as the pages build them) read by the owner, and the compare select read by the approved allocator, each with no error and the expected rows.

Green on the unrevoked lane (verbose, every arm by name):

```
 (a) an approved allocator's readViewerAum holds the published id with its aum and neither the draft nor an unknown id
 (b) a plain verified manager who is neither owner nor allocator gets an empty Map, not null
 (c) the Discovery read path as the allocator shows AUM with the seeded figure
 (d) the same path as the plain manager shows no AUM column and no row carries an own aum key
 (e) the owner's latest wizard draft comes back from readLatestWizardDraft with its seeded aum and a non-null kind
 (f) the owner's readViewerAum over its own draft holds the seeded draft aum (the owner arm admits any status)
 (g) the owner edit round trip: the form's update shape with no returning select is accepted and the gated read returns the new figure
 (h) the owner's list and edit selects and the allocator's compare select, built as the pages build them, are readable by a signed-in client
 advertises the live-DB skip reason
 Test Files  1 passed (1)
      Tests  9 passed (9)
```

`grep -acE '\((f|g|h)\) ' src/lib/authenticated-dollar-live-probe.test.ts` prints `4` (3 arms plus the header sentence). `npm run typecheck` and eslint on the file clean (one postgrest-js select-parser cast fixed in the compare arm).

### Neuter, RED, byte restore (the arms can fail)

Byte backup `cp`'d aside; (f)'s expected figure bumped by one and (g)'s update changed to resend the seeded figure:

```
 × (f) the owner's readViewerAum over its own draft holds the seeded draft aum (...)
 × (g) the owner edit round trip: ...
AssertionError: expected 7654321 to be 7654322 // Object.is equality
AssertionError: expected 7654321 to be 9876543 // Object.is equality
      Tests  2 failed | 7 passed (9)
RESTORED   (cp back, cmp clean)
```

Then GREEN: `Tests  9 passed (9)`.

Tracer feedback gate (auto mode, `<verify>` automated): the verify command's `Tests +N passed` check with no `failed|skipped` passed (`VERIFY_OK`) before expanding.

## Task 2: every signed-in reader survives PR-3's grant shape

Baseline (unrevoked lane), saved to `CORPUS_BEFORE`:

```
sql-corpus: files=135 pass=128 fail=0 whole-file-skip=0 lane-only=7
```

Baseline FAIL lines: none

Simulate: a scratch SQL file in the session scratchpad (never in the repo) that, for `authenticated` on `public.strategies` and `public.strategy_analytics`, captures every column it can SELECT, `REVOKE SELECT ON TABLE ... FROM authenticated`, then `GRANT SELECT (<captured minus aum, trade_metrics, volume_metrics, exposure_metrics>)` through `EXECUTE format`; applied with `psql -X -v ON_ERROR_STOP=1 -f`. Pre-state `t|t` (table-level SELECT held on both tables).

Bite reading (verify 1):

```
f|f|t|t
```

(the four columns refused, no table-level SELECT, `name` / `api_key_id` / `computed_at` readable, INSERT/UPDATE/DELETE kept.)

Database-side readers (verify 2):

```
db-side readers policies|views|invoker_fns=0|0|0
```

Whole-row function listing (non-SECURITY DEFINER public functions whose body names `strategies` or `strategy_analytics` together with `SELECT *`, `%ROWTYPE`, `to_jsonb(` or `row_to_json(`): the query returned zero rows, so there is nothing to classify.

Readers under the revoke (verify 3), authenticated and anonymous live-probe files together, every arm green:

```
anon-strategies-live-probe: (b) (c) (e) (f) (h) (i) (j) (k) (l) (a) (n) (o) (p) (q) (r) (s) (t) (u) (v) (w)x4 (x) (y) (z) and the skip-reason advert, all passed
authenticated-dollar-live-probe: (a) (b) (c) (d) (e) (f) (g) (h) and the skip-reason advert, all passed
 Test Files  2 passed (2)
      Tests  36 passed (36)
PROBE_OK
```

Under the revoke the new arms can fail (neuter, RED, byte restore): the edit select given `, aum`:

```
 × (h) the owner's list and edit selects and the allocator's compare select, built as the pages build them, are readable by a signed-in client
AssertionError: the edit page select must not be refused: expected { code: '42501', details: null, …(2) } to be null
      Tests  1 failed | 8 passed (9)
RESTORED   (cp back, cmp clean; the file is clean against HEAD)
```

Ledger (verify 4):

```
[live-db-ledger] executed: 472 test(s) (472 passed, 0 failed), 81 skipped, 553 collected, across 52 file(s)
[live-db-ledger] ledger: 0 entr(y/ies) (see scripts/live-db-execution-ledger.txt)
[live-db-ledger] OK — the failing set is EXACTLY the ledger (0/0). Every corpus file executed; no arm outside the ledger failed; no ledger entry has gone stale.
```

Corpus after the revoke (verify 5), saved to `CORPUS_AFTER`:

```
sql-corpus: files=135 pass=125 fail=3 whole-file-skip=0 lane-only=7
FAIL supabase/tests/test_anon_dollar_columns_revoke.sql
FAIL supabase/tests/test_strategies_anon_grants.sql
FAIL supabase/tests/test_strategy_analytics_anon_grants.sql
```

The three new FAIL lines with their arms (the `TEST FAILED (...)` lines; class level, no request shape):

```
test_anon_dollar_columns_revoke.sql:323: TEST FAILED (K1): a role lost SELECT on a dollar-valued column it must keep (missing role/table.column: authenticated/strategies.aum, authenticated/strategy_analytics.exposure_metrics, authenticated/strategy_analytics.trade_metrics, authenticated/strategy_analytics.volume_metrics). ...
test_strategies_anon_grants.sql:271: TEST FAILED (KEEP 1): a role lost a privilege it must keep on public.strategies (missing role/verb: authenticated/SELECT; authenticated SELECT on api_key_id: t). ...
test_strategy_analytics_anon_grants.sql:231: TEST FAILED (KEEP 1): a role lost a table-level privilege it must keep on public.strategy_analytics (missing role/verb: authenticated/SELECT). ...
```

The verify-5 comparison printed exactly those three paths as the newly failing set and the `K1` / `KEEP 1` arm checks passed (`CORPUS_DIFF_OK`). For plan 15's rewrite list these are the only three; no other gate and no reader failed.

Teardown: `down` printed `Stopped supabase local development setup.` / `down complete`; `--assert-teardown` printed `surviving quantalyze containers -> 0 (measured; docker ps exited 0)` and exit 0; `docker ps` empty. The scratch grant died with the lane. `e2e-seeded` is not run here (as planned): PR-3's own CI run replays the real migration and drives the signed-in flows (plan 16 names it merge-blocking).

## Task 3: pre-open checks

Precondition: `297-05-SUMMARY.md` carries the line `PROD-READING-PR1: overloads=1 secdef=t stable=t path=t shape=t anon=f auth=t svc=t ledger=t auth_table_select=t,t` (`grep -axF` exit 0).

`git fetch -q origin`: `origin/main` is `6b01b90c9`, and `git merge-base --is-ancestor origin/main HEAD` is true, so there was nothing to merge (no VERSION / package.json / CHANGELOG conflict to resolve; PR-2's release entry is the ship's).

Verify 1 (the PR-2 suites and censuses, typecheck, lint):

```
 Test Files  77 passed (77)
      Tests  1727 passed (1727)
(typecheck: exit 0)
[check-canonical-domain] OK - 4739 tracked files scanned, none mention the retiring domain outside the pinned allowlist.
[check-demo-credential-digests] OK — 13864 tracked files, 302042496 bytes scanned against 4 digest rows; 0 matches.
```

Verify 2 (readers-only diff). Deviation, as the orchestrator directed: a TWO-DOT `git diff --name-only origin/main HEAD` (a three-dot diff from the old merge base would re-include PR-1's files). Non-`.planning` paths, 29 files (`2959 insertions(+), 217 deletions(-)`), no `supabase/`, `.github/`, `analytics-service/` path, and the one allowed `scripts/` path; `VERSION`, `package.json` and `CHANGELOG.md` are not in the diff:

```
scripts/live-db-lane-corpus.mjs
src/__tests__/computed-at-reader-census.test.ts
src/__tests__/phase-149-my-strategies-parity.test.ts
src/app/(dashboard)/compare/page.test.tsx
src/app/(dashboard)/compare/page.tsx
src/app/(dashboard)/discovery/[slug]/page.test.tsx
src/app/(dashboard)/discovery/[slug]/page.tsx
src/app/(dashboard)/strategies/StrategiesSection.tsx
src/app/(dashboard)/strategies/[id]/edit/page.test.tsx
src/app/(dashboard)/strategies/[id]/edit/page.tsx
src/app/(dashboard)/strategies/new/wizard/page.test.tsx
src/app/(dashboard)/strategies/page.key-pill.test.tsx
src/app/(dashboard)/strategies/page.merged.test.tsx
src/app/(dashboard)/strategies/page.table.test.tsx
src/app/(dashboard)/strategies/page.tsx
src/app/api/strategies/draft/[id]/route.test.ts
src/app/api/strategies/draft/[id]/route.ts
src/app/api/strategies/wizard-draft/route.test.ts
src/lib/anon-strategies-projection.test.ts
src/lib/authenticated-dollar-live-probe.test.ts
src/lib/dollar-figures.test.ts
src/lib/dollar-figures.ts
src/lib/factsheet/viewer-aum.parity.test.ts
src/lib/queries.trade-venues.test.ts
src/lib/queries.ts
src/lib/signed-in-dollar-census.test.ts
src/lib/wizard/draft-query.test.ts
src/lib/wizard/draft-query.ts
src/test/helpers/select-census.ts
```

`DIFF_OK`.

Known, not this plan's: `npm run schema:functions:check` is RED on origin/main and on this branch (ratchet-stale `read_strategy_dollar_figures` row) until PR #1545 merges; recorded as owned by #1545, nothing edited here (the orchestrator merges origin/main again afterwards). `.planning/phases/.../deferred-items.md` carries plan 08's related `COMPARED_FLOOR` item.

### Ready to open (PR-2)

- PROD reference: `PROD-READING-PR1: overloads=1 secdef=t stable=t path=t shape=t anon=f auth=t svc=t ledger=t auth_table_select=t,t` (297-05-SUMMARY.md; PR-1 merged as #1544, `2b326b45d`).
- File list: the 29 paths above.
- Proof: the simulated PR-3 grant (bite `f|f|t|t`), 36/36 probe arms, ledger 0/0, corpus red only in the three PR-3 rewrites at K1 / KEEP 1 / KEEP 1; db-side readers `0|0|0`.
- Text the ship's CHANGELOG must carry:
  - signed-in readers no longer name the four dollar-valued columns (`strategies.aum`, `strategy_analytics.trade_metrics`, `volume_metrics`, `exposure_metrics`): the owner pages, Compare and Discovery read explicit column lists, and the figure arrives through `read_strategy_dollar_figures`;
  - Discovery shows AUM only for an approved allocator; the owner's surfaces (My Strategies, edit page, wizard draft, draft route) read the owner's figure through the gated read and fail loud when it does not answer;
  - `[285.1-CENSUS-ALIAS-BLOB]` is closed by this PR: this ship deletes its TODOS entry and names it (CLAUDE.md TODOS rule (b)); `[285.1-AUTHENTICATED-DOLLAR-READ]` stays open until PR-3;
  - known limit: until PR-3 the column grant still lets any signed-in user read the four columns directly;
  - the admin match queue question is resolved by the founder ruling of 2026-12-20 ("Admins may see AUM", scope "Match queue only"): the match queue keeps showing AUM to an admin through its service-role read, untouched; 194 D-12 stands everywhere else.
- The orchestrator runs the phase code review on PR-2, ships it, and appends `PR-2: #<number>` to this SUMMARY.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] postgrest-js select-parser cast in the new compare arm**
- **Found during:** Task 1 (`npm run typecheck`)
- **Issue:** the compare select's `->` / `->>` aliases defeat postgrest-js's select parser, so `(r as { id: string })` was a TS2352 error.
- **Fix:** cast the rows through `unknown` with a one-line comment (the same reason `strategies/page.tsx` casts its list).
- **Files modified:** src/lib/authenticated-dollar-live-probe.test.ts
- **Commit:** e64b307a7

### Plan-text deviations (no behaviour change)

- Task 3's `git merge origin/main` was a no-op (origin/main already an ancestor of HEAD).
- Task 3's diff check ran two-dot (`git diff origin/main HEAD`), per the orchestrator, not the plan's three-dot form.
- No PR-number extraction was needed in this plan, so the `tr -dc '0-9'` pitfall from plan 05 did not arise.

## Known Stubs

None. No placeholder or empty-value data path was introduced.

## Threat Flags

None. No endpoint, table or schema was added. T-297-40 and T-297-41 are mitigated as the plan states (the simulated revoke proven to bite, arms (f) to (h) and the owner round trip green under it); T-297-42 by Task 3's precondition; T-297-43 by recording catalogue booleans and arm names only.

## Notes

- No PROD or TEST connection, no push, no change under `supabase/`, `.github/` or `scripts/`, and STATE.md, ROADMAP.md and TODOS.md are untouched. The scratch revoke file lived only in the session scratchpad; no migration was written.
- AGENTS.md asks for the Next.js guide before a Next.js code change: this plan changed one test file, no Next API.
- No `.planning/WINDOWS.md` entry: no stub, skipped test or unrun verify was left behind.

## Self-Check: PASSED

- FOUND commit `e64b307a7` as an ancestor of HEAD
- FOUND `src/lib/authenticated-dollar-live-probe.test.ts` on disk with arms (f), (g), (h)
- Docker lane torn down (`--assert-teardown`: 0 surviving containers); `297-PR2-REVIEW.md` untouched

PR-2: #1546
