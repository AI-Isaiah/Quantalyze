# Phase 248: SQLGATES2 - Pattern Map

**Mapped:** 2026-12-01
**Files analyzed:** 22 (13 modified, 5 new, 4 pointer/registry edits)
**Analogs found:** 21 / 22 (one partial: the PROD subset-check step has no sibling, see "No Analog Found")

All analog paths below were verified git-TRACKED (`git ls-files --error-unmatch`) in the 248 worktree. None is a gitignored capability mirror. Line numbers are from HEAD `02b856ef6` of this worktree and drift with every phase that adds an arm; cite by symbol when you transcribe them into a plan.

CONTEXT.md governs where it differs from RESEARCH.md. The one place it differs is the no-op verdict string; see "Conflicts the planner must resolve" at the end.

## File Classification

| New/Modified File | Role | Data Flow | Closest Analog | Match Quality |
|---|---|---|---|---|
| `src/lib/anon-strategies-projection.test.ts` (rewrite axis half) | test (source census) | transform (parse source, assert) | itself (existing scanners `selectArgAfter`/`isWildcard`/`strategiesSelects`) + `src/__tests__/check-route-contract.test.ts` import of `parsePublicRoutes` | exact (self) |
| `supabase/tests/test_strategies_anon_grants.sql` (+GRANT 5a/5b, +2 twins) | SQL gate | request-response (catalogue read) | same file, arms GRANT 1/GRANT 3 | exact (self) |
| `supabase/tests/test_strategy_analytics_trade_fetch_provenance.sql` (+arms 1b-3b, 4b, 7-9b, setup list) | SQL gate | CRUD (RLS read/deny, trigger states) | same file arms 1-6; `test_strategies_private_owner_isolation.sql` (role-switch reads); `test_strategy_shares_rls.sql` (R1-safe 42501 probes) | exact (self) + role-match |
| `supabase/migrations/down/20261010130000-rollback.sql` (+counted backup) | manual DB script (off auto-apply) | batch | same file's precondition/verify DO blocks | exact (self) |
| `.github/workflows/supabase-migrate.yml` `apply-test` (`Push migrations to TEST`, `fetch-depth`, setup-node, job `outputs:`) | CI workflow step | event-driven (push range) + request-response (psql ledger read) | same step; `redump-dump` job (`outputs:` + setup-node + `steps.<id>.outputs`); `plan` job (`outputs:`/`GITHUB_OUTPUT`) | exact (self) + role-match |
| `.github/workflows/supabase-migrate.yml` `apply` (PROD subset check, ZERO guard) | CI workflow step | request-response | `apply-test` step's `versions_of`/`applied_versions_of` awk + planned!=applied refusal | role-match (see No Analog) |
| `scripts/pushed-migration-files.mjs` (new) | utility (thin CLI caller) | transform (git diff list) | `scripts/sql-gate-subset.mjs` `derivePush` (second caller of `pushRangeFiles`) | role-match |
| `src/__tests__/pushed-migration-files.test.ts` (new) | test (temp git repos) | file-I/O | `scratchRepo` export in `scripts/classify-changed-paths.mjs:889`; `src/__tests__/sql-mutation-scope-step.test.ts` | role-match |
| `src/__tests__/supabase-migrate-test-first.test.ts` (wiring tests move) | test (executed shell + calibrate) | request-response | itself (`EXECUTED (TEST)`, `EXECUTED (PROD)`, `calibrate`, `runScript`, `PSQL_STUB`) | exact (self) |
| `src/__tests__/applied-migration-forward-corrections.test.ts` (new) | test (byte/sha pin + register parse) | file-I/O | `src/__tests__/baseline-wiring-claim.test.ts:119-140` (sha256 of a committed file) + `calibrate` idiom + `c0331Comment` normaliser | role-match |
| `docs/migration-forward-corrections.md` (new) | doc (register) | n/a | `docs/sql-gate-lineage.md` (header voice) | style-match |
| `docs/runbooks/migration-failure.md` (pointer + remedy text) | doc | n/a | its own `## Never edit a merged migration` section (`:68`) | exact (self) |
| `scripts/mutation-floors.mjs` (ARMS_FLOOR) | config (ratchet) | n/a | its own `// RAISED ... MEASURED ...` comment blocks above `export const ARMS_FLOOR` | exact (self) |
| `src/__tests__/mutation-annotation-parser.test.ts`, `mutation-runner-floors.test.ts`, `gate-family-meta.test.ts` | test (census registries) | n/a | the same files' current literals (see Shared Patterns) | exact (self) |
| `analytics-service/routers/cron.py`, `analytics-service/tests/test_cron_router.py` | pointer comments | n/a | the existing citation text | exact (self) |
| `TODOS.md`, `CHANGELOG.md`, `VERSION`, `package.json` | ledger | n/a | CLAUDE.md "CHANGELOG discipline" / "TODOS.md holds open work only" | rule |

## Pattern Assignments

### `src/lib/anon-strategies-projection.test.ts` (test, source census) - SQLG-01

**Analog:** itself plus `scripts/check-route-contract.ts` (`parsePublicRoutes`, exported at `:268`; imported by `src/__tests__/check-route-contract.test.ts:13` via `"../../scripts/check-route-contract"`). `PUBLIC_ROUTES` is a non-exported const (`src/proxy.ts:19`); do NOT export it (Next requires `proxy.ts` to export a single function). Keep the scanners at `:79-204`; only the hand lists (`ANON_ROUTE_DIRS` `:46-55`, `ANON_ROUTE_EXEMPTIONS` keyed by `hits` `:61-69`, `ANON_READERS` `:208`) are replaced.

**Imports pattern** (existing `:38-43`, add the parser import):
```typescript
import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync, lstatSync, realpathSync } from "fs";
import { join, relative, resolve } from "path";
import { STRATEGY_PUBLIC_COLUMNS_ARR } from "./constants";
// add: import { parsePublicRoutes } from "../../scripts/check-route-contract";
```

**Scanner to keep** (existing `:79-86`, `:100-204` are reusable verbatim): `FROM_STRATEGIES = /\.from\s*\(\s*["'`]strategies["'`]\s*\)/g`, `selectArgAfter(src, fromEnd)`, `isWildcard(arg)`, `strategiesSelects(src)`.

**Anti-pattern to remove (the defect):** the exemption keyed by hit count (`:57-69`, `:271-278`). A wildcard added elsewhere in an exempt file keeps `hits: 1` green. Replace with `{ file, select, auth, reason }`: match each flagged select by (file, whitespace-normalised select text), require the `auth` literal (`"if (!user) {"`, `"export const GET = withAuth("`, `"export const POST = withAuth("`) to appear ABOVE the select's index, and fail by name on a stale entry (both directions) exactly as the existing `exemptHits` loop does for counts.

**Fail-loud-on-empty pattern** (copy from existing `:259-261`): an empty parse must never read as a pass.
```typescript
it("walks a non-trivial file set (a wrong root must not read as clean)", () => {
  expect(files.length).toBeGreaterThan(20);
});
```
Apply the same to `parsePublicRoutes(...)` (`length >= 20`, `toContain("/factsheet")`), since it returns `[]` when the array is not found.

**Reader axis:** enumerate by `.from("strategies")` hit and enclosing top-level declaration with `/^(export )?(async )?(function|const|let|class) (\w+)/gm`, NOT by the existing `functionBody` regex (`:174-179`, `^export (?:async )?function NAME`), which cannot see `export const getMyAllocationDashboard = cache(`. The found set must equal a `READER_CLASSES` map in both directions (10 symbols per RESEARCH; CONTEXT lists 9). Keep the two per-reader tests at `:216-232`.

**PROOF-01 neuters (RED by name, byte backup + `cp` + `cmp`):** append a fake route to `PUBLIC_ROUTES`; `select("*")` in `src/app/api/trades/upload/route.ts`; alter the Lane B select; add a fake exported wildcard reader in `src/lib/queries.ts`. The file's "HONEST SCOPE" header paragraph (`:28-35`) stays true; name the new axes in it.

---

### `supabase/tests/test_strategies_anon_grants.sql` (SQL gate) - SQLG-02

**Analog:** same file. Insert GRANT 5a/5b between GRANT 4 (ends `:~173`) and `WRITE 1` (`:176`). The twin edits the declaration at `:86`: `v_hidden_column_exemptions TEXT[] := ARRAY[]::TEXT[];`. Declare `v_hidden_missing TEXT; v_hidden_readable TEXT;` beside `v_missing` (`:92`).

**Edit-twin shape** (existing precedent for a prose `RED-UNDER:` immediately followed by a one-line `RED-UNDER-M:` object, from `:105-108`):
```sql
  -- RED-UNDER: hand the column back to anon on the live lane — ...
  -- RED-UNDER-M: {"arm":"GRANT 1","apply":[{"kind":"sql","stmt":"GRANT SELECT (api_key_id) ON public.strategies TO anon"}]}
  IF has_column_privilege('anon', v_rel, 'api_key_id', 'SELECT') THEN
    RAISE EXCEPTION 'TEST FAILED (GRANT 1): ...';
  END IF;
```

**New arms** (RESEARCH "Code Examples", executed 9/9 under the real runner). The needle MUST be newline-anchored, or `occurrences` reads 3 once two twins quote the declaration (Pitfall 1, GRAMMAR rule 2):
```sql
  -- RED-UNDER-M: {"arm":"GRANT 5a","apply":[{"kind":"edit","file":"supabase/tests/test_strategies_anon_grants.sql","find":"ARRAY[]::TEXT[];\n  v_ungranted","replace":"ARRAY['no_such_column']::TEXT[];\n  v_ungranted","occurrences":1}]}
  -- RED-UNDER-M: {"arm":"GRANT 5b","apply":[{"kind":"edit","file":"supabase/tests/test_strategies_anon_grants.sql","find":"ARRAY[]::TEXT[];\n  v_ungranted","replace":"ARRAY['name']::TEXT[];\n  v_ungranted","occurrences":1}]}
```
5a (existence, non-dropped) goes first because `has_column_privilege(..., 'no_such_column', ...)` raises a raw 42703; 5b uses the `attnum` overload (never errors), the same call shape as GRANT 3 `:122`: `has_column_privilege('anon', v_rel, a.attnum, 'SELECT')`. `sectionOfIdentity("GRANT 5a")` collapses to `GRANT 5`.

**Housekeeping in the same file:** header "THE SEVEN ARMS" (`:12`) and the closing `RAISE NOTICE` (`:~209`) move to the new count. Gate edit is a file edit (not a `sql` step), so GRAMMAR rule 3b (failure branches survive byte-identical) is untouched because the edit is on the declaration, outside any failure branch.

---

### `supabase/tests/test_strategy_analytics_trade_fetch_provenance.sql` (SQL gate) - SQLG-03

**Analog:** same file arms 1-6 (`:~78-249`) for the split-and-twin shape; role-switch reads from `supabase/tests/test_strategies_private_owner_isolation.sql:136-166`; R1-safe 42501 probe from `supabase/tests/test_strategy_shares_rls.sql:1124-1145` (`EXCEPTION WHEN insufficient_privilege`, never `WHEN OTHERS`).

**Layered twin (arm 1 today carries both columns in one composite IF at `:115`; split into `1` (`t`) and `1b` (`s`))**. Existing layered shape to copy (`:111`, arm 1):
```sql
  -- RED-UNDER-M: {"arm":"1","apply":[{"kind":"edit","file":"supabase/migrations/20261010130000_strategy_analytics_trade_fetch_provenance.sql","find":"ADD COLUMN IF NOT EXISTS trades_fetched_at timestamptz NULL,","replace":"ADD COLUMN IF NOT EXISTS trades_fetched_at timestamp NULL,","occurrences":1},{"kind":"edit","file":"supabase/migrations/20261010130000_strategy_analytics_trade_fetch_provenance.sql","find":"AND ((c.column_name = 'trades_fetched_at' AND c.data_type <> 'timestamp with time zone')","replace":"AND ((c.column_name = 'trades_fetched_at' AND FALSE)","occurrences":1}]}
```
The `1b/2b/3b` twins follow RESEARCH `:301-304` (1b is THREE edits: type, `jsonb_typeof` -> `json_typeof`, verify term; 2b and 3b two each). Every migration-shape twin must also strip the matching migration verify term or the apply aborts and the gate never runs (GRAMMAR Shape 3; Pitfall 2).

**CHECK-definition arm 4b** (after arm 4(c), `:~211`; widening twin so arm 4 stays green and 4b is first):
```sql
  SELECT pg_get_constraintdef(c.oid) INTO v_def FROM pg_constraint c
   WHERE c.conrelid = 'public.strategy_analytics'::regclass
     AND c.conname = 'strategy_analytics_series_provenance_is_object';
  -- RED-UNDER-M: {"arm":"4b","apply":[{"kind":"edit","file":"supabase/migrations/20261010130000_strategy_analytics_trade_fetch_provenance.sql","find":"jsonb_typeof(series_provenance) = 'object');","replace":"jsonb_typeof(series_provenance) IN ('object', 'number'));","occurrences":1}]}
  IF v_def IS DISTINCT FROM $d$CHECK (((series_provenance IS NULL) OR (jsonb_typeof(series_provenance) = 'object'::text)))$d$ THEN
```
Executor must read the live PG17 string on the local stack (A2); if it differs, normalise rather than hard-code. The constraint name is `strategy_analytics_series_provenance_is_object`; copy it from arm 4 (the `GET STACKED DIAGNOSTICS v_cname` comparison) rather than retyping it.

**Denial/read-boundary probe (R1-safe; record state in the handler, assert after `RESET ROLE`).** Copy this skeleton (RESEARCH `:537-557`, modelled on the two analogs above):
```sql
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_other::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  v_n := NULL; v_state := NULL;
  BEGIN
    SELECT count(*) INTO v_n FROM public.strategy_analytics
     WHERE strategy_id = v_sid AND (trades_fetched_at IS NOT NULL OR series_provenance IS NOT NULL);
  EXCEPTION WHEN insufficient_privilege THEN
    v_state := SQLSTATE;          -- assignment only: a probe here would be lint rule R1
  END;
  RESET ROLE;
  -- RED-UNDER-M: {"arm":"7","apply":[{"kind":"sql","stmt":"CREATE POLICY zz_twin_read_leak ON public.strategy_analytics FOR SELECT TO authenticated USING (true)"}]}
  IF v_state IS NULL AND v_n IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'TEST FAILED (7): ...', v_n;
  END IF;
```
Pair with a `7-OWN` positive control (owner reads its own unpublished row) so a policy hiding everything cannot pass the negative arms; the same "harness proof" rationale is written out at `test_strategies_private_owner_isolation.sql:149-161` (`RLS 2`). For write denial, `GET DIAGNOSTICS v_n = ROW_COUNT` and an unchanged re-read; accept 42501 as equally valid (baseline grants UPDATE at table level, so the policy denies by 0 rows). Seed with INSERTs only (the baseline has BEFORE UPDATE triggers). `8b` carries `"neuter":[{"arm":"8"}]` (GRAMMAR "Neuter semantics" at `GRAMMAR.md:576`; precedent: `test_strategy_shares_rls.sql` `NO-DELETE 1` with `"neuter":[{"arm":"SHAPE 3"}]`).

**Item 5 (arms 9/9b):** NOT closed at HEAD (RESEARCH finding 6). `RED-UNDER-SETUP` at `:77` becomes the 29-entry chain: fixtures `01, 07, 02, 03, 10`, `supabase/migrations/20260405061912_rls_policies.sql`, then the reaper gate's chain from `supabase/tests/test_strategy_analytics_stuck_computing_reaper.sql:188` (`RED-UNDER-SETUP`, tracked), provenance migration LAST (so `scripts/sql-gate-subset.mjs` selects the gate on a push that changes it). Per-arm lane time rises about 1.9 s -> 3.0 s; record it.

**Header housekeeping:** the file's own Arm list `:~14-32` and the `⚠️ WHAT ARM 5 MEASURES` paragraph must name the new arms; identities need a digit before any suffix (`:~48-52`).

---

### `supabase/migrations/down/20261010130000-rollback.sql` (manual script) - SQLG-03 backup

**Analog:** same file. Insert AFTER the `$precondition$` block (`:55-70`) and BEFORE the first `DROP CONSTRAINT` (`:72`). It is excluded from VAC-04 and the frozen-spine guard, but its edit matches the push trigger `supabase/migrations/**`, so this phase's own merge push applies zero versions (drives the SQLG-04 extension).

**Pattern to copy for the count guard:** the file's own named-dollar-quote DO block style (`$precondition$`, `$verify$`) with `RAISE EXCEPTION 'Rollback 20261010130000 refused: ... Nothing was dropped.'`. New block (RESEARCH `:571-593`, run on the lane):
```sql
CREATE TABLE public.strategy_analytics_provenance_backup_20261010130000 AS
  SELECT strategy_id, trades_fetched_at, series_provenance, now() AS backed_up_at
    FROM public.strategy_analytics
   WHERE series_provenance IS NOT NULL OR trades_fetched_at IS NOT NULL;
ALTER TABLE public.strategy_analytics_provenance_backup_20261010130000 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.strategy_analytics_provenance_backup_20261010130000 FROM PUBLIC, anon, authenticated;
DO $backup$ ... compares counts, RAISE EXCEPTION on mismatch, RAISE NOTICE 'backed up % ...' $backup$;
```
Plain `CREATE TABLE` (never `IF NOT EXISTS`); RLS + REVOKE in the same transaction (the table lands in PostgREST-exposed `public`). Update the `⚠️ DATA` header paragraph (`:13-15`) and the "What it drops" list (`:10-12`). Check `scripts/lint-app-guc.mjs` and `scripts/lint-migration-data-dependence.mjs` stay at their counts.

---

### `.github/workflows/supabase-migrate.yml` `apply-test` - SQLG-04 (a) classification and no-op verdict

**Analog:** the step itself (`Push migrations to TEST`, `:980`) and `redump-dump` (`:1289-1330`) for job `outputs:` and `setup-node`.

**Job outputs precedent** (`plan`, `:272-273`; `redump-dump`, `:1300-1301`; consumer `redump-push` `:1496` reads `needs.redump-dump.outputs.changed`):
```yaml
    outputs:
      configured: ${{ steps.check.outputs.configured }}
```
For `apply-test` add `proven_versions: ${{ steps.push-test.outputs.proven_versions }}` and `noop_verdict: ${{ steps.push-test.outputs.noop_verdict }}`, give the step `id: push-test`. A step writes with `echo "configured=true" >> "$GITHUB_OUTPUT"` (`:306`). Note the step's name is pinned by `TEST_PUSH_STEP` in the wiring test (`"Push migrations to TEST"`), so ADD the `id`, do not rename.

**Checkout and node precedent.** `apply-test`'s checkout today is depth 1 (`:381-383`, `persist-credentials: false` only). Deep checkout precedent: `.github/workflows/migration-policy.yml:104-107` and `ci.yml:112` (`fetch-depth: 0   # the classifier diffs against the base branch`) plus the SHA-pinned setup-node used verbatim in three places:
```yaml
      - uses: actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1  # v7.1.0
        with:
          node-version: 22
```
(`ci.yml:113-115`, `supabase-migrate.yml:1330-1332`, `:1514`). `critical-regressions.test.ts` requires `persist-credentials: false` on every checkout; keep it beside `fetch-depth: 0`.

**How workflows call node helpers + event fields (never inline `${{ }}` in `run:`)** (`ci.yml:141-145`, `:162-166`):
```yaml
      - id: classify
        run: node scripts/classify-changed-paths.mjs
        env:
          PUSH_BEFORE_SHA: ${{ github.event.before }}
          PUSH_FORCED: ${{ github.event.forced }}
          GH_TOKEN: ${{ github.token }}
```
`apply-test`'s existing step env is `IS_PUSH: ${{ github.event_name == 'push' }}` (`:981-982`); add `PUSH_BEFORE_SHA` and `PUSH_FORCED` the same way. The helper path in the script is `"${GITHUB_WORKSPACE}/scripts/pushed-migration-files.mjs"`; the wiring harness already sets `GITHUB_WORKSPACE=ROOT` (`runScript`, `:477`).

**Psql read idiom with redaction (copy, do not reinvent).** From the marker step (`:727-746`):
```bash
dsn="${TEST_DB_SESSION_URL}"
rc=0
marker="$(PGCONNECT_TIMEOUT=15 timeout 30 psql "${dsn}" -X -q -A -t -v ON_ERROR_STOP=1 \
  -c "SELECT shobj_description(oid, 'pg_database') FROM pg_database WHERE datname = current_database();" \
  2>"${RUNNER_TEMP}/marker.err")" || rc=$?
if [ "${rc}" -ne 0 ]; then
  echo "::error::the database identity marker could not be read (psql exited ${rc}). ..."
  sed -E -f "${GITHUB_WORKSPACE}/scripts/redact-psql-stderr.sed" "${RUNNER_TEMP}/marker.err" >&2 \
    || echo "::error::psql's stderr could not be redacted and is therefore withheld entirely." >&2
  exit 1
fi
```
The annotation goes BEFORE the redaction (a failing `sed` under `set -e` must not eat the diagnosis). Softening tokens banned in this job: `|| true`, `|| :`, `exit 0`, `2>/dev/null`, `set +e`, `::warning` (`SOFTENING_TOKENS`, `supabase-migrate-test-first.test.ts:273-283`); capture with `|| rc=$?` / `|| list_rc=$?` as `:1030-1038` does. `psql` is already installed by `Install psql client` (`:475`). `grep -a` is mandatory.

**Positive-floor / MEASURE_FAIL idiom to mirror** (`:1030-1044`): an unreadable or empty read is `MEASURE_FAIL`, never "nothing wrong":
```bash
list_rc=0
list_rows="$(grep -ac '[0-9]\{14\}' "${RUNNER_TEMP}/test-migration-list.txt")" || list_rc=$?
if [ "${list_rc}" -gt 1 ]; then echo "::error::MEASURE_FAIL: ..."; exit 1; fi
if [ "${list_rows}" -eq 0 ]; then echo "::error::MEASURE_FAIL: ..."; exit 1; fi
```

**Where the new logic sits.** After the `planned != applied` refusal (`:1005-1012`) and replacing the body of `if [ "${IS_PUSH}" = "true" ] && [ "${applied_n}" -eq 0 ]` (`:1013-1016`). Keep the scrape functions `versions_of`/`applied_versions_of` (`:994-999`) untouched. The full classification-and-verdict tail was executed over 13 scenarios; copy it from RESEARCH `:598-643` and adapt to CONTEXT (see conflict below: the verdict string, and the ledger-class family match `statements[1] LIKE 'SEEDED %' OR statements[1] ~* 'NOT executed on'` with NULL/empty = unexecuted).

**Error-text change:** remove "re-run via 'gh workflow run supabase-migrate.yml --ref main'" from `:1014` and `:1648`. KEEP it at `:252` (the `dispatch-ref-guard` message) and in the verdict job's cause (1) at `:1192`; they tell a wrong-ref dispatcher the correct command and are not a way past a refusal.

---

### `.github/workflows/supabase-migrate.yml` `apply` (PROD) - SQLG-04 (b) subset check and ZERO guard

**Analog:** the `apply-test` scrape + refusal shape, one environment over (the PROD step re-implements the same awk functions at `:1626-1646`). The PROD job already has `needs: [plan, apply-test]` (`:1535`), so `needs.apply-test.outputs.*` is available with no `needs` edit.

**Pass outputs through `env:` (never inline):** add to the `Push migrations to production` step env (`:1558-1563`):
```yaml
          PROVEN_ON_TEST: ${{ needs.apply-test.outputs.proven_versions }}
          NOOP_VERDICT: ${{ needs.apply-test.outputs.noop_verdict }}
```
The script runs `set -euo pipefail`, so both must be defined for every run.

**Insertion point:** BETWEEN `supabase db push --include-all --dry-run 2>&1 | tee /tmp/prod-dry-run.txt` (`:1625`) and `supabase db push --include-all 2>&1 | tee /tmp/prod-push.txt` (`:1626`). Use a NEW function name (`plan_versions_of`), not `versions_of`: `extractScrapeFragment` slices the wiring test from `versions_of() {` to the first `applied="$(` line (Pitfall 6). Body per RESEARCH `:656-667` (fail closed: non-empty plan with empty proof set refuses; empty plan passes).

**ZERO guard (`:1647`):** `if [ "${IS_PUSH}" = "true" ] && [ "${applied_n}" -eq 0 ]; then` gains `&& [ "${NOOP_VERDICT}" != "<exact verdict>" ]` (exact string match only, per CONTEXT).

---

### `scripts/pushed-migration-files.mjs` (utility, new) - SQLG-04 seam caller

**Analog:** `scripts/sql-gate-subset.mjs` `derivePush` (`:1112-1121`), the existing second caller of `pushRangeFiles`, whose own header (`classify-changed-paths.mjs:228-232`) states the rule: "a second CALLER of one diff, never a second implementation."

**Seam contract** (`classify-changed-paths.mjs:245-275`): `pushRangeFiles({ before, forced, cwd })` returns `{ ok:true, sha, files }` or `{ ok:false, reason }`, NEVER throws, refuses before-SHA absent / not 40-or-64 hex / all zeros / `forced=true` / not a commit in the clone / not an ancestor of HEAD, and diffs two-dot `--no-renames -z`.
```javascript
// sql-gate-subset.mjs:1120 — how an existing caller invokes it
const pushRange = pushRangeFiles({ before: env.PUSH_BEFORE_SHA, forced: env.PUSH_FORCED, cwd });
```
New script (RESEARCH `:646-652`): import `{ existsSync }` and `pushRangeFiles`, read `process.env.PUSH_BEFORE_SHA`/`PUSH_FORCED`, on `!r.ok` write `MEASURE_FAIL: the pushed range cannot be determined: ${r.reason}` to stderr and `process.exit(2)`, else print files starting `supabase/migrations/` that EXIST at HEAD, one per line. Keep `down/` paths in the output (the workflow classifies them), so the "exactly empty set" test can list changed paths by name.

Header/imports style: `sql-gate-subset.mjs:80-100` (`node:` builtins first, relative `.mjs` imports with the extension).

---

### `src/__tests__/pushed-migration-files.test.ts` (test, new) - Wave 0

**Analog:** `scratchRepo(label)` (`classify-changed-paths.mjs:889-911`, exported: returns `{ dir, g, commit, cleanup }`, makes PR-merge-shaped commits by default) and `src/__tests__/sql-mutation-scope-step.test.ts` (imports at `:23-28`: `execFileSync`, `spawnSync`, temp dirs). Cases to cover: absent / zero / forced / non-ancestor `before`, a deleted file dropped, `down/` kept, a rename (D + A), exit code 2 on a refusal. Run the script with `spawnSync("node", [script], { cwd: scratch.dir, env: { PUSH_BEFORE_SHA, PUSH_FORCED } })`.

---

### `src/__tests__/supabase-migrate-test-first.test.ts` (wiring tests) - SQLG-04

**Analog:** itself. 2982 lines; read by symbol. Helpers: `calibrate` (`:360-382`), `extractRunScript` (`:384-412`), `runScript` (`:427-488`), `TIMEOUT_STUB` (`:490`), `PSQL_STUB` (`:1604`), step-name constants (`:~492-500`, `TEST_PUSH_STEP`, `PROD_PUSH_STEP`).

**`calibrate()` (the in-test mutant idiom; use it for every new predicate)** (`:360-382`):
```typescript
function calibrate(label, mutate, predicate, text = WF): void {
  const mutant = mutate(text);
  expect(mutant, `CALIBRATION ${label}: the mutation produced an identical string, so the twin proves nothing`).not.toBe(text);
  expect(predicate(text), `${label}: the predicate is FALSE on the real file`).toBe(true);
  expect(predicate(mutant), `CALIBRATION ${label}: the predicate did NOT flip on the mutant ...`).toBe(false);
}
```

**`defanged` executed-shell idiom** (`:1977-2001`): delete the guard from the EXTRACTED script text, run that, and assert the step now passes where it used to refuse, proving the test measures the guard:
```typescript
const defanged = script.replace(
  /if \[ "\$\{IS_PUSH\}" = "true" \] && \[ "\$\{applied_n\}" -eq 0 \]; then\n[\s\S]*?\nfi\n/,
  "",
);
expect(defanged, "CALIBRATION: the zero-applied guard was not found to remove").not.toBe(script);
const defangedRun = runScript(defanged, { TEST_DB_SESSION_URL: "...", IS_PUSH: "true", STUB_PUSH_VERSIONS: "" }, { stubs: { supabase: SUPABASE_STUB }, files: { "test-dry-run.txt": "" } });
expect(defangedRun.status, "CALIBRATION: ... this test is not measuring the guard").toBe(0);
```
⛔ That regex stops at the FIRST `\nfi\n` (`:1977-1980`). The new block nests `fi`s, so re-anchor it (for example end-anchor on the block's unique last line, or defang by replacing only the guard's `exit 1` the way `:686` does: `script.replace(/\nexit 1(?=\s*$)/, "\n:")`). Each refusal arm (seeded, recorded-only, no-row, unparseable row, 0 rows, psql failure, unreadable range, forced push, unclassifiable name) needs its own defang or `calibrate` mutant.

**`EXECUTED (TEST)` arm to extend** (title `:1898`; scenario runner `:1900-1927`): it currently supplies only a `supabase` stub. The new tail also calls `psql`, `timeout`, `node`, `git` and writes `${GITHUB_OUTPUT}`. Add to `runScript` opts: stubs `psql` (prints a `version|class` fixture; model on `PSQL_STUB` `:1604-1618`, which switches on a `*_STUB_MODE` env) and `timeout: TIMEOUT_STUB`; env `GITHUB_OUTPUT` (a file in the throwaway dir; `RUNNER_TEMP` is that dir, `:470-472`), `PUSH_BEFORE_SHA`, `PUSH_FORCED`; and a throwaway git repo built by a script prelude in the scenario cwd (`runScript` cwd is the throwaway dir, `:479-481`, so `git init` + two commits there and `export PUSH_BEFORE_SHA=$(git rev-parse HEAD~1)` works). Keep asserting `nothingOnPush` exit 1 with `ZERO migrations` and `schema_migrations` in the output (`:1957-1971`) and `nothingOnDispatch` exit 0 with `tolerated` (`:1973-1980`).

**`EXECUTED (PROD)` arm** (title `:2475`; runner `:2480-2493`, hard-coded `/tmp/...` paths): add `PROVEN_ON_TEST` and `NOOP_VERDICT` env; add arms: a planned version not in the proof set refuses BEFORE the push (assert the stub's push line never printed), proven set passes, empty plan passes, dispatch with an unproven version refuses, ZERO guard tolerates only the exact verdict.

**Text-order pin:** use `liveCommandIndex(block, cmd)` (`:161`) with `DRY_RUN_CMD`/`PUSH_CMD`-style constants as `:972-974` do for TEST, to pin that the subset check sits between the PROD dry-run (`:1625`) and push (`:1626`); the PROD analog is at `:1516-1528`.

**Removed-advice pin:** assert `gh workflow run supabase-migrate.yml --ref main` is absent from both ZERO messages and still present in `dispatch-ref-guard` (`:252`) and the verdict cause (`:1192`).

**Comment-pin normaliser** (reuse if a comment's claim is pinned; `c0331Comment`, `:2025-2056`): strips `#` and collapses whitespace so the pin binds to the claim, not the wrap; THROWS when the anchor or the comment lines are missing so an empty string cannot satisfy `not.toContain`.

---

### `src/__tests__/applied-migration-forward-corrections.test.ts` (test, new) - SQLG-05

**Analog:** `src/__tests__/baseline-wiring-claim.test.ts:119-140` (sha256 of the committed bytes against a recorded value; refuses ambiguity) plus `calibrate` and the `c0331Comment` normaliser from the wiring test. Existing sha256 users, for import style: `baseline-wiring-claim.test.ts:32`, `local-stack-lane-wiring.test.ts:42`, `drift-check-scripts.test.ts`.
```typescript
import { createHash } from "node:crypto";
const actual = createHash("sha256").update(readFileSync(BASELINE_SQL)).digest("hex");
expect(actual, `... does not hash to the value ... records ...`).toBe(recorded?.[1]);
```
Measured at this worktree: `supabase/migrations/20260907130000_ledger_refresh_switch_to_system_flags.sql` sha256 = `110c9203cd0af357fa3d9ac1879819294f3ad1f23253e96fd2c8027c13bb98f3` (re-measured, matches RESEARCH).

**Shape:** predicates take TEXT/BYTES so `calibrate` can run them on in-memory mutants (one flipped byte; one deleted anchor); the applied file is never edited on disk. Anchors in `20260911130000` (`:104`, `:113`, `:125`, `:132`): `TWO CORRECTIONS TO 20260907130000, CARRIED HERE RATHER THAN MADE THERE`, `1. ITS VAC-04 BLOCK CONTRADICTS ITS OWN MASTHEAD.`, `2. ITS COMMENT-STRIP RESIDUAL NAMES ONE DIRECTION WHERE THERE ARE TWO.`, `its check 6 is absence`; normalise with `s.replace(/^\s*--\s?/gm, "").replace(/\s+/g, " ").trim()`. Also parse `docs/migration-forward-corrections.md`: each row's corrector file must exist and contain that row's anchor (so the register cannot rot). PROOF-01 by hand: flip one hex char of the sha constant from a byte backup, see RED, `cp` back, `cmp`.

---

### `docs/migration-forward-corrections.md` (register, new) - SQLG-05

**Analog (voice only):** `docs/sql-gate-lineage.md`. Header pattern (`:1-24`): H1, a "Moved out of ... on <date>. **This file is HISTORY, not instructions.**" line, then `⛔` notes that restating numbers in prose is a defect and values are read by symbol. Reuse the idioms: dated entries, `⛔`/`⚠️` markers, citing constants by symbol, and no restated live numbers. The register itself is a table: applied migration | defect | corrected in | where (section/anchor) | pin. First row: `20260907130000` | contradictory VAC-04 acknowledgement block and one-directional check-6 comment-strip note | `20260911130000` | section "TWO CORRECTIONS TO 20260907130000" | `applied-migration-forward-corrections.test.ts`.

**Placement is load-bearing:** `docs/` only. `supabase/migrations/**` is the apply-test push trigger (`supabase-migrate.yml:157-160`); a file there starts a run that applies nothing (Pitfall 8). `docs/sql-gate-lineage.md` is a header-declared HISTORY file, not the register's home.

**Pointer in `docs/runbooks/migration-failure.md`** (`:68-72`, `## Never edit a merged migration`): add one sentence linking the register, and the new remedy wording (ship the change as a NEW migration version; no sanctioned path for a comment edit of a seeded-era version).

---

### Floors and registries (config + census tests) - moved in the same PR

**Analog:** the files' current literals; all measured numbers in RESEARCH `:425-440` are for the prototype's arm set and MUST be recomputed with `node scripts/mutation-runner/run.mjs --parse-only` after the final arm set is fixed.

- `scripts/mutation-floors.mjs`: `export const ARMS_FLOOR = 1128;` (symbol; the dated block directly above it is the justification and must contain `MEASURED` and a `YYYY-MM-DD` per `gate-family-meta.test.ts:576-577`). Copy the existing form:
  `// RAISED 1127 -> 1128 2026-11-28 (Phase 224 DEADLEFTOVERS, review fix SFH M1): +1 twinned arm, C3, in test_deadleftovers_drop.sql (11 -> 12 arms): ... MEASURED: \`--parse-only\` printed \`arms: 0/1128/0\`; the \`--file\` diagnostic run printed \`arms: 12/12/0\`, \`biting: 12\` ... FILES_FLOOR stays 102. WAIVED_CEILING stays 0.`
- `src/__tests__/gate-family-meta.test.ts`: registry key `"scripts/mutation-floors.mjs :: ARMS_FLOOR=1128"` (~`:945`) with a dated `CURRENCY` note after it; the label must change in the SAME commit as the constant.
- `src/__tests__/mutation-annotation-parser.test.ts`: `armsSeen` (`:1142`), `stepsSeen` (`:1217`) and `needles.length` (`:2206`) literals; `edit`/`insert-after` steps only (sql steps skipped).
- `src/__tests__/mutation-runner-floors.test.ts`: `totalAnchored` literal (`:785`), the many 1127/1128/1129 literals in the synthetic FULL log (RESEARCH lists the lines), and the two per-file rows `  file test_strategies_anon_grants.sql: sections 7 / judged 7 / annotated 7 / waived 0 / biting 7` and `  file test_strategy_analytics_trade_fetch_provenance.sql: sections 7 / judged 7 ...` (their biting column must sum to the aggregate).
- `ci.yml` needs NO edit (reads floors by symbol); 406 KB vs the 460,800 byte ceiling; coordinate with Phase 249 if that changes.
- A PR editing `scripts/mutation-floors.mjs` is "machinery" and runs the FULL `sql-mutation` corpus (20-minute ceiling); the local cheap gate is `node scripts/mutation-runner/run.mjs --subset-from <list>`.

---

## Shared Patterns

### RED-UNDER-M twin grammar (applies to every new SQL arm: SQLG-02, SQLG-03)
**Source:** `scripts/mutation-runner/GRAMMAR.md` (rule 2 `occurrences` required and measured, rule 3a/3b/3c identity rules, "Neuter semantics" `:576`, Shapes `:463-527`).
**Apply to:** the 2 anon-grants arms and the ~10 provenance arms.
- `sql` step: live-DB statement after the apply list (use for grants, policies, triggers; a migration verify block cannot abort it). `edit`: byte-exact `find` with `occurrences` equal to the measured count, which counts the annotation's own quotes (newline-anchor the needle). A twin may not inject a `TEST FAILED (` literal and may not rewrite a failure branch.
- `neuter`: names ANOTHER arm to no-op when that arm structurally fires first (`"neuter":[{"arm":"8"}]`); the runner asserts the neutered arm's text is absent from the output.
- Layered migration twin: also strip the matching term of the migration's own verify block.
- Every identity carries a digit before any suffix (`5a`, `1b`, `7-OWN`).

### R1-safe denial probes (lint rule R1, `scripts/lint-sql-gates.mjs`, `R1-exception-handler-probe`)
**Source:** `supabase/tests/test_strategies_anon_grants.sql:140-168` (GRANT 4) and `test_strategy_shares_rls.sql:1124-1145`.
**Apply to:** SQLG-03 arms 7, 7b, 8, 8b.
```sql
  SET LOCAL ROLE anon;
  v_state_key := NULL; v_sqlstate_key := NULL; v_msg_key := NULL;
  BEGIN
    PERFORM api_key_id FROM public.strategies LIMIT 1;
  EXCEPTION WHEN OTHERS THEN
    v_state_key := 'denied'; v_sqlstate_key := SQLSTATE; v_msg_key := SQLERRM;
  END;
  RESET ROLE;
  IF v_state_key IS DISTINCT FROM 'denied' OR v_sqlstate_key IS DISTINCT FROM '42501' ... THEN RAISE EXCEPTION 'TEST FAILED (GRANT 4): ...';
```
The handler only assigns; the assertion follows `RESET ROLE`. Prefer `WHEN insufficient_privilege` over `WHEN OTHERS` for new arms (a typo then fails raw). Add a positive control so a policy hiding everything cannot pass the negative arms.

### Gate verification commands (per gate; paste output verbatim into the plan SUMMARY)
- `node scripts/mutation-runner/run.mjs --file <gate.sql>` (each new arm must read `RED (identity ok)`)
- `node scripts/lint-sql-gates.mjs` and `node scripts/lint-sql-gates.mjs --self-test`; `node scripts/lint-app-guc.mjs` and `--self-test`
- `node scripts/mutation-runner/run.mjs --parse-only` (recompute floors)

### PROOF-01 neuter discipline
**Apply to:** every gate and wiring arm. Neuter, see RED naming the arm, restore with `cp` from a byte backup, verify with `cmp`, see GREEN. Never `git checkout`/`restore`/`stash` on uncommitted work. SQL gates: the runner mutates only scratch copies (so its output is the proof). Wiring tests: in-test `calibrate()` mutants and `defanged` script variants; manual workflow neuters from a byte backup of `supabase-migrate.yml`.

### CI gate integrity in `apply-test`
**Source:** `supabase-migrate-test-first.test.ts:273-283` (`SOFTENING_TOKENS`, scanned over `apply-test` minus the acquire/release copies) and the workflow's own comments at `:1030-1055`.
**Apply to:** all new shell in `apply-test`: no `|| true` / `|| :` / `exit 0` / `2>/dev/null` / `set +e` / `::warning`; capture exit codes with `|| rc=$?`; `grep -a`; redact psql stderr via `scripts/redact-psql-stderr.sed`; event fields and proof sets travel through `env:` only.

### Never edit an applied migration; no new file under `supabase/migrations/**`
**Apply to:** SQLG-05 (the applied file stays byte-identical; a vitest pin holds it) and every doc/register. Only `down/20261010130000-rollback.sql` is edited there, and it is what triggers the no-op path on this phase's own merge.

### Ship hygiene
CHANGELOG entry (same commit as the 4-digit VERSION bump, VERSION and package.json byte-equal; never `npm version`); delete the five closed TODOS entries and repoint the `analytics-service/routers/cron.py` and `analytics-service/tests/test_cron_router.py` citations of `[167.1.2.2.2-PROVENANCE-GATE-RESIDUALS]` (arms are `9` and `9b`); nothing under `.planning/` on the ship branch; no skip-trailer tokens in commit text; no secrets, project refs, PROD ids or home paths in tracked text.

---

## Conflicts the planner must resolve

1. **No-op verdict string and PROD tolerance (CONTEXT vs RESEARCH).** RESEARCH publishes `noop_verdict=tolerated-noop` for BOTH (i) a push changing no version file and (ii) a changed version whose TEST row is `applied`, and keys PROD's ZERO guard on `tolerated-noop`. CONTEXT (locked extension) names only `noop_verdict=no-version-changed` for the exactly-empty changed-version set, and says PROD's ZERO guard tolerates ONLY that exact string. Use CONTEXT's string. Consequence to decide explicitly: under (a), case (ii) is tolerated at TEST but PROD's ZERO guard would still refuse it (applied zero, verdict not the tolerated string). Either leave PROD refusing it (conservative, matches "nothing unexecuted can reach PROD" and the locked wording), or add a second named verdict. Do not blend; record the choice and test both outcomes.
2. **Route exclusion list size.** CONTEXT says a directory with no strategies reads is "scanned but not named" (orchestrator-decided, reversible) while the Discretion bullet says it "must be named". The newer decided line wins: name only unresolvable entries (`/strategy`); print the scanned-route table.
3. **Reader count.** CONTEXT's code-context lists 9 readers; RESEARCH measured 10 (`getMyAllocationDashboard` is `export const ... = cache(`). Classify all 10.

## No Analog Found

| File | Role | Data Flow | Reason |
|---|---|---|---|
| PROD "proven-on-TEST subset" step block in `apply` | CI step | request-response | No existing job consumes another job's `outputs:` as a gate input in this workflow (`redump-push` reads `needs.redump-dump.outputs.changed` only as an `if:`, `:1496`). Use the TEST step's awk-scrape + named-refusal shape and RESEARCH `:656-667`. |
| Executed-shell harness with a throwaway git repo prelude | test infra | file-I/O | `runScript` has no git support today. Nearest: `scratchRepo` (`classify-changed-paths.mjs:889`) for JS tests; for the executed bash step, init the repo in a script prelude inside `runScript`'s throwaway cwd, or extend `runScript` opts with a `prelude`. |
| Local-stack CLI plan reading (SQLG-05 (a)) | manual measurement | n/a | No existing recorded reading; procedure is RESEARCH `:396-422` (scratch `--workdir`, loopback assert, teardown proof). Docker stop and cleanup go in the executor brief. |

## Metadata

**Analog search scope:** `src/lib`, `src/__tests__`, `scripts/`, `supabase/tests`, `supabase/migrations` (+`down/`), `.github/workflows` (`supabase-migrate.yml`, `ci.yml`, `migration-policy.yml`), `docs/`
**Files scanned/read:** about 25 (targeted reads; the 2982-line wiring test and 1676-line workflow were read by region, no range read twice)
**Pattern extraction date:** 2026-12-01

## PATTERN MAPPING COMPLETE
