#!/usr/bin/env node
/**
 * BASELINE-CONTENT-DRIFT — the committed `supabase/schema/baseline.sql` pinned
 * to the MIGRATION CHAIN, not merely to its own changelog (Phase 164.5,
 * criterion 7).
 *
 * ── THE DEFECT CLASS THIS EXISTS FOR ───────────────────────────────────────
 * Phase 164.5's co-edit gate fires on a BYTE CHANGE to `baseline.sql`. It
 * structurally CANNOT fire in the other direction: a migration changes a
 * function body, `baseline.sql` is left untouched, and nothing notices. That is
 * exactly what Phase 164.7 did — two ledger bodies moved on 2026-09-07 and the
 * committed dump still describes the pre-164.7 shape. Left unpinned, a
 * migration squash would freeze that drift into the new floor permanently, so
 * decision D-04 lands this gate BEFORE any squash.
 *
 * ── WHAT IT COMPARES, AND WHAT IT DOES NOT ─────────────────────────────────
 * FUNCTION BODIES ONLY. No tables, no columns, no policies, no triggers, no
 * grants, no indexes, no defaults, no extensions. The gate PRINTS that boundary
 * on every run — a gate that reads green while blind is this repository's named
 * defect class, and the only defence is saying out loud what was not measured.
 *
 * The "applied migration chain" side is `supabase/schema/functions/*.sql`: a
 * HERMETIC TEXT-REPLAY rendering of `supabase/migrations/**` produced by
 * `scripts/dump-sql-functions.ts`, whose own currency is enforced by that
 * script's `--check` gate. It is NOT a live replay, and that is not a shortcut:
 * `supabase/schema/BASELINE.md` records the measurement — 69 of 262 migrations
 * fail to replay from empty, from at least six independent causes, one of which
 * (`20260823120000_revoke_api_keys_insert.sql`) refuses BY DESIGN to run
 * against a database it cannot identify. A full replay is IMPOSSIBLE here, not
 * merely slow. `dump-sql-functions.ts`'s own header carries the matching limit:
 * tables/columns/policies/triggers evolve via incremental `ALTER`s that a
 * text-replay cannot reconstruct, which is why the chain side is functions-only
 * and why this gate inherits that boundary rather than pretending past it.
 *
 * ── WHY IT WRITES NO NORMALIZER (D-05 of Phase 164.3) ──────────────────────
 * `scripts/sql-body-normalize.mjs` is the DECLARED SINGLE shared normalizer and
 * already implements this comparison (`diffFunctionBodies()`, its `--diff-bodies`
 * mode). This file imports it. It re-implements no extraction, no normalization
 * and no hashing — a second normalizer would be a second definition of what
 * "the same body" means, which is the coupling D-05 exists to forbid.
 *
 * ── EVERY STATUS IS DISPOSITIONED. NONE IS SILENTLY IGNORED ────────────────
 *   MATCH             pass.
 *   DRIFT             finding (allowlistable) — the gate's primary target — or
 *                     awaiting-redump when the chain file's source migration is
 *                     not carried by the dump (the section below).
 *   SNAPSHOT_MISSING  finding (allowlistable) — the chain has a function the
 *                     committed dump has no body for — or awaiting-redump on the
 *                     same condition.
 *   SNAPSHOT_ONLY     finding (allowlistable) — a committed body whose
 *                     same-named chain counterpart matched something else.
 *                     `sql-body-normalize.mjs` calls this "advisory"; a status
 *                     that is merely advisory to a GATE is a status the gate is
 *                     blind to, so it is a finding here. It is ZERO on today's
 *                     tree, so this strictness costs nothing and buys the claim
 *                     that no status is unhandled.
 *   UNCOMPARABLE      MEASURE_FAIL, exit 1. NEVER a pass, never allowlistable.
 *                     An absent measurement is not a zero (D-02).
 *
 * ── AWAITING-REDUMP: A MIGRATION THE DUMP DOES NOT CARRY YET IS NOT DRIFT ──
 * (Phase 279 LEFT-03.) A DRIFT or SNAPSHOT_MISSING row, on a function with NO
 * CONTENT_DRIFT_ALLOWLIST row, whose chain file's `-- source migration:` header
 * names a basename that `supabase/schema/baseline-carried-migrations.txt` does
 * NOT list, while that marker's `baseline-sha256:` equals the sha256 of the
 * committed `baseline.sql` bytes, is printed as `awaiting-redump` and is not a
 * finding. The verdict reads the TREE only: no allowlist row, no event name, no
 * git history, so it applies on push and pull request alike.
 *
 * WHY THE WINDOW EXISTS. The committed dump is a PROD dump, and PROD cannot
 * carry a migration before that migration has merged and applied. At the merge
 * sha the tree is therefore behind the chain by construction for every function
 * the migration defines, and no job ordering can change that tree.
 *
 * WHY THIS DOES NOT MASK REAL DRIFT. Every commit that moves the dump runs this
 * gate against its own marker (compose, in `redump-push`, and `sql-gate-lint` on
 * that commit's push) and must print `findings 0`. That certifies the snapshot
 * equals the chain for every carried, not-allowlisted function at the carried
 * frontier. With the marker's sha binding, the only body that can then disagree
 * without a finding is one that a not-yet-carried migration moved.
 *
 * FAIL-CLOSED. The classification lives only inside the not-allowlisted branch,
 * so an allowlisted function never reaches it: an uncarried redefinition of one
 * is `allowlist-hash-moved`. SNAPSHOT_ONLY, UNCOMPARABLE, a function whose
 * chain file has no source header (or whose header segment holds more than one
 * definition), and every row of a run whose marker cannot bind (absent, no sha
 * line, another dump's sha, empty or malformed) stay findings; the unavailable
 * binding is ONE MEASURE_FAIL naming the reader's defect kind. An uncarried
 * source counts as awaiting only when that basename exists in the tree's
 * top-level `supabase/migrations/*.sql`: a header naming a missing or
 * misspelled file stays a finding, and an unreadable directory is ONE
 * MEASURE_FAIL. The listing is read lazily too. The marker is
 * read by the same `judgeCarriedMarker` the lane and compose use, and only when
 * a row needs it. A clean tree with a deleted marker is therefore green HERE
 * and is caught by `check-baseline-currency.mjs --replay-set` in the lane jobs
 * and in compose.
 *
 * THE NAMED LIMIT. A re-dump that never lands leaves the function awaiting
 * forever: this gate does not time-bound the window. That red lives in Supabase
 * Migrate (`apply-test`, `apply`, `redump-dump` or `redump-push` fails on that
 * merge's run), which is where it belongs.
 *
 * TAMPER LIMITS, NAMED AND NOT CLAIMED CLOSED. A hand edit that removes a
 * basename from the marker keeps the sha binding, so it could make a carried
 * migration's real drift read awaiting. That is bounded by the lane replaying
 * the migration onto a dump that already carries it, and by review of
 * `supabase/schema/**`. A hand edit to a `-- source migration:` header fails
 * `tsx scripts/dump-sql-functions.ts --check`.
 *
 * OUTPUT. The census line stays a raw status count. `findings N` excludes the
 * awaiting rows; one `awaiting-redump N` line prints on EVERY run, at zero too,
 * then one plain stdout line per awaiting row (never `::`-prefixed, never
 * stderr), so `parseBaselineDriftLog` and `tolerateBaselineDrift` in
 * `scripts/classify-changed-paths.mjs` read the same as before.
 *
 * CHECKED AGAINST THE SIX RED MERGES (probe run 2026-12-09, each tree extracted
 * with `git archive`; pre-fix each had exactly the one attributed finding,
 * post-fix each reads ok with exactly that function awaiting):
 *   416a2efb6  enforce_api_keys_insert_writer_fence/0  SNAPSHOT_MISSING  20261127220100_api_keys_insert_fence.sql
 *   9a6e30391  set_compute_job_seed_hold/3             SNAPSHOT_MISSING  20261128120000_compute_job_seed_hold.sql
 *   07fd2c9c1  first_hop_enqueue_sweep/0               DRIFT             20261128210000_deadleftovers_drop.sql
 *   dc3d3dd7c  sanitize_user/1                         DRIFT             20261201150000_sanitize_user_finite_ban.sql
 *   d96d15669  ops_staleness_check/0                   DRIFT             20261202160000_ops_staleness_delivery_and_episodes.sql
 *   7b26ee804  enqueue_ledger_refresh_for_strategies/0 DRIFT            20261206103400_ledger_fanout_key_ahead_releases_cap.sql
 * Controls on 7b26ee804: the attributed migration added to its marker reads red
 * again (one content-drift finding), and a marker path that does not exist is
 * one `marker-unreadable` MEASURE_FAIL with the row kept as a finding.
 *
 * ── THE ALLOWLIST IS A DATED RATCHET, NOT A MUTE BUTTON ────────────────────
 * P-03 of the plan chose PRECEDENT B (a dated, name-AND-HASH-pinned ratchet)
 * over PRECEDENT A (shipping the gate red for an interval): this phase exists
 * because an artifact was committed with no staleness gate and no consumer, and
 * a gate that cannot block for an interval reproduces that class in a smaller
 * form. So the gate ships GREEN with its known drift PINNED.
 *
 * Each row pins the `snapshotHash`/`candidateHash` PAIR, not the name. Three
 * consequences, each proven by a self-test arm and by task 2's mutation arms:
 *
 *   • a DIFFERENT drift on an already-allowlisted function still FAILS
 *     (`allowlist-hash-moved`) — a name-only row would be a mute button;
 *   • an allowlisted function that is now MATCH FAILS (`allowlist-stale`),
 *     telling the operator to delete the row — the list may only SHRINK;
 *   • a row without both hash fields is refused at startup
 *     (`allowlist-malformed`) — the shape cannot degrade into a name list.
 *
 * ⛔ A red corpus run from here is a REGRESSION. It is NEVER cleared by adding
 * a row. What DOES clear a row is naming in `clearedBy`: a regeneration of
 * `supabase/schema/baseline.sql` from PROD — a separate REVIEWED act on a
 * credential-bearing surface, which also moves the sha recorded in
 * `supabase/schema/BASELINE.md`.
 *
 * ── OUTPUT CONTRACT: NEVER BODY TEXT. THIS REPOSITORY IS PUBLIC ────────────
 * Findings carry names, argument counts, sha256 hashes and differing-line
 * counts — nothing else. That is `sql-body-normalize.mjs`'s own hard
 * requirement (its header, "prints no body text in any reporting mode") and it
 * matters because a PROD body can contain a surgical patch that exists nowhere
 * in this repo. MEASURE_FAILs deliberately use `::error::` with NO `file=`
 * field, so counting `::error file=` can never be inflated by a measurement
 * failure — the same split `scripts/lint-app-guc.mjs` uses.
 *
 * ── USAGE (CI pastes these lines VERBATIM — mode identity) ─────────────────
 *   node scripts/baseline-content-drift-check.mjs             # the real corpus
 *   node scripts/baseline-content-drift-check.mjs --self-test # synthetic arms
 */
import {
  readFileSync,
  readdirSync,
  existsSync,
  realpathSync,
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  rmSync,
} from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";

import { diffFunctionBodies, extractFunctionDefs } from "./sql-body-normalize.mjs";
import { judgeCarriedMarker } from "./check-baseline-currency.mjs";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

/** Repo-relative, so the header, the CI step and every finding name one path. */
export const SNAPSHOT_FILE = "supabase/schema/baseline.sql";

/** The tree's migrations, whose top-level basenames a source header must name. */
export const MIGRATIONS_DIR = "supabase/migrations";

/** Which migrations the dump already carries, bound to the dump's sha256. */
export const MARKER_FILE = "supabase/schema/baseline-carried-migrations.txt";

/**
 * [WR-C] The PARTIAL-drop ratchet. The `compared === 0` floor below catches a
 * TOTAL parse failure; the SP-C05 class it cites is a parser that stops
 * recognising **a** definition, and the measurement it names (`sanitize_user$v2`,
 * 2026-08-29) is a SINGLE one. Reproduced 2026-09-08 through the real
 * `checkRepo`: a 3-file chain with one unparseable definition read
 * `compared 2, findings 0, ok true`, exit 0 — clean, while a function had
 * silently left the corpus on BOTH sides at once.
 *
 * MOVED 2026-09-18 (Phase 164.1.1 plan 01), 122 -> 123: an ADDITION, not a
 * removal. `public.prod_prober_cadence_check()` enters the chain via forward
 * migration 20260918120000, so the chain side gains one comparable function.
 * ⚠️ It is compared but NOT matched — the committed baseline.sql predates the
 * migration, so this same function is simultaneously the gate's one
 * SNAPSHOT_MISSING finding until the post-apply regeneration
 * (`[BASELINE-REGEN-164.1.1]`). Raising this floor records the function joining
 * the corpus; it does NOT suppress that finding, and must not be used to.
 *
 * MOVED 2026-09-26 (Phase 167.1.2 ACCOUNTTRUTH plan 03), 123 -> 125: two
 * ADDITIONS, not removals. `public.enforce_api_keys_account_share_same_owner()`
 * and `public.set_departed_key_history_inclusion(uuid, text)` enter the chain via
 * forward migration 20260925120000. MEASURED on the real corpus: `functions
 * compared 125 — MATCH 117, DRIFT 6, SNAPSHOT_MISSING 2`. ⚠️ Same shape as the
 * 164.1.1 move above: both are SNAPSHOT_MISSING findings, and the migration's
 * re-based `reconnect_allocator_api_key` is a DRIFT finding, until baseline.sql
 * is regenerated from PROD after the apply. Raising this floor records the two
 * functions joining the corpus; it does NOT suppress those findings.
 *
 * MOVED 2026-10-09 (Phase 167.1.2.2.2 TRADESYNC plan 03), 125 -> 126: one
 * ADDITION, not a removal. `public.cron_sync_tick()` enters the chain via forward
 * migration 20261010140000_cron_sync_tick.sql. MEASURED on the real corpus by
 * `node scripts/baseline-content-drift-check.mjs`: `functions compared 126 — MATCH
 * 122, DRIFT 3, SNAPSHOT_MISSING 1`. ⚠️ Same shape as the 164.1.1 and 167.1.2
 * moves above: the function is compared but NOT matched, so it is the gate's one
 * SNAPSHOT_MISSING finding until baseline.sql is regenerated from PROD after the
 * apply (recorded as a dated `snapshot-only` row in NAME_SET_RATCHET in
 * scripts/dump-sql-functions.ts, cleared by that re-dump). Raising this floor
 * records the function joining the corpus; it does NOT suppress that finding.
 *
 * MOVED 2026-10-14 (Phase 170.6.1 DISCOVERYPHONE plan 01), 126 -> 127: one
 * ADDITION, not a removal. `public.get_published_trade_venues(uuid[])` enters the
 * chain via forward migration 20261019120000_get_published_trade_venues.sql.
 * MEASURED on the real corpus by `node scripts/baseline-content-drift-check.mjs`:
 * before the snapshot file, `functions compared 126 — MATCH 123, DRIFT 3,
 * SNAPSHOT_MISSING 0`; after it, `functions compared 127 — MATCH 123, DRIFT 3,
 * SNAPSHOT_MISSING 1`. ⚠️ Same shape as the TRADESYNC move above: the function is
 * compared but NOT matched, so it is the gate's one SNAPSHOT_MISSING finding until
 * baseline.sql is regenerated from PROD after the apply (recorded as a dated
 * `snapshot-only` row in NAME_SET_RATCHET in scripts/dump-sql-functions.ts, cleared
 * by that re-dump). Raising this floor records the function joining the corpus; it
 * does NOT suppress that finding, which the post-apply re-dump clears.
 * MOVED 2026-10-13 (Phase 164.6.8 OUTAGEALERT plan 02), 126 -> 127: one
 * ADDITION, not a removal. `public.ops_staleness_check()` enters the chain via
 * forward migration 20261020120000_ops_staleness_check.sql. Same shape as the
 * 167.1.2.2.2 move above: the function is compared but NOT matched, so it is the
 * gate's one SNAPSHOT_MISSING finding until baseline.sql is regenerated from PROD
 * after the apply (recorded as a dated `snapshot-only` row in NAME_SET_RATCHET in
 * scripts/dump-sql-functions.ts, cleared by that re-dump). Raising this floor
 * records the function joining the corpus; it does NOT suppress that finding.
 *
 * MOVED 2026-10-14 (Phase 164.6.8 OUTAGEALERT, merge with origin/main), 127 -> 128: one
 * ADDITION, not a removal. Both branches had raised this floor 126 -> 127 for their own
 * new function (main: NAVBREACH's `strategy_analytics_hold_computed_at_until_success`,
 * which the re-dump taken after its apply to PROD then moved into MATCH; this branch:
 * `public.ops_staleness_check()`), so git saw two identical edits and kept 127. The merged
 * corpus holds both: MEASURED by `node scripts/baseline-content-drift-check.mjs` on the
 * merged tree, `functions compared 128 — MATCH 124, DRIFT 3, SNAPSHOT_MISSING 1`. The one
 * SNAPSHOT_MISSING row is `ops_staleness_check/0`, the function whose migration is not on
 * PROD yet. The ratchet test read `the real corpus now compares 128 function(s) but
 * COMPARED_FLOOR is pinned at 127` first. Raising this floor records the function joining
 * the corpus; it does NOT suppress that finding.
 *
 * MEASURED 2026-09-08 at this tree: 122. Same contract as `FILES_FLOOR` /
 * `ARMS_FLOOR` in scripts/mutation-runner/run.mjs — pinned AT the measured
 * value, so a drop is a hard failure and a legitimate removal is an EXPLICIT
 * edit here rather than a silent decrement. ⛔ Never lower this to make a red
 * run green; a drop means either a real removal (say so, in the same commit) or
 * the parser blinding itself, which is the whole defect.
 *
 * MOVED 2026-10-14 (Phase 167.1.2.1 RECONMARKER, merge of origin/main, CR-01 /
 * O-3), 127 -> 128. The two branches each added ONE function to the chain and
 * each read 127 alone against the 126 they started from: main's NAVBREACH
 * ships `public.strategy_analytics_hold_computed_at_until_success()`
 * (20261013120000), RECONMARKER ships
 * `public.backfill_api_keys_history_reconstructed_at()` (20261014120000); the
 * union is 126 + 2 = 128. MEASURED by `node scripts/baseline-content-drift-check.mjs`
 * on the merged tree: `functions compared 128 — MATCH 121, DRIFT 5,
 * SNAPSHOT_MISSING 2`. ⚠️ Both added functions are SNAPSHOT_MISSING findings
 * (and `log_audit_event/4` and `request_allocator_holdings_sync/1`, re-based by
 * RECONMARKER's migrations, are DRIFT findings) until baseline.sql is
 * regenerated from PROD after the apply; raising this floor records the
 * functions joining the corpus and does NOT suppress those findings.
 *
 * MOVED 2026-10-14 (Phase 170.6.1 DISCOVERYPHONE plan 03, merge of origin/main),
 * 128 -> 129. The plan 01 move above read 126 -> 127 against the 126 that branch
 * started from; origin/main then took the RECONMARKER and NAVBREACH additions
 * (-> 128), so the union with `public.get_published_trade_venues(uuid[])` is
 * 128 + 1 = 129. MEASURED by `node scripts/baseline-content-drift-check.mjs` on the
 * merged tree: `functions compared 129 — MATCH 125, DRIFT 3, SNAPSHOT_MISSING 1`
 * (the one finding is the new function). Raising this floor records the function joining the corpus; it does NOT
 * suppress its SNAPSHOT_MISSING finding, which the post-apply re-dump clears.
 *
 * MOVED 2026-10-14 (Phase 164.6.8 OUTAGEALERT plan 08, release merge with origin/main v0.131.5.1),
 * 129 -> 130: one ADDITION, not a removal. `public.ops_staleness_check()` enters the chain via
 * forward migration 20261020120000_ops_staleness_check.sql, on top of main's 129 (whose last
 * addition was DISCOVERYPHONE's `get_published_trade_venues`, now carried by the baseline).
 * MEASURED by `node scripts/baseline-content-drift-check.mjs` on the committed merged tree:
 * `functions compared 130 — MATCH 126, DRIFT 3, SNAPSHOT_MISSING 1`. The one SNAPSHOT_MISSING
 * finding is `ops_staleness_check/0`, whose migration is not on PROD yet (recorded as a dated
 * `snapshot-only` row in NAME_SET_RATCHET in scripts/dump-sql-functions.ts, cleared by the re-dump
 * taken after the apply). The ratchet test read `the real corpus now compares 130 function(s) but
 * COMPARED_FLOOR is pinned at 129` first. Raising this floor records the function joining the
 * corpus; it does NOT suppress that finding.
 *
 * MOVED 2026-10-15 (Phase 164.9.3.1 FANINGRAPH plan 10), 130 -> 131: one ADDITION, not a removal.
 * `public._fan_in_lock_rows(uuid[], boolean)` enters the chain via forward migration
 * 20261024120000_fan_in_graph_and_decision_cascade.sql (the ancestor-first lock helper). MEASURED by
 * `node scripts/baseline-content-drift-check.mjs` on the committed phase tree: `functions compared
 * 131 — MATCH 123, DRIFT 7, SNAPSHOT_MISSING 1`; the SNAPSHOT_MISSING finding is
 * `_fan_in_lock_rows/2`, whose migration is not on PROD yet, so it clears with the re-dump taken
 * after the apply. The ratchet test read `the real corpus now compares 131 function(s) but
 * COMPARED_FLOOR is pinned at 130` first (found by the plan's final unit run; the plan's census
 * list did not name this floor). Raising this floor records the function joining the corpus; it
 * does NOT suppress any finding.
 * MOVED 2026-10-15 (Phase 167.1.2.2.2.1 OKXHISTORY plan 09), 130 -> 131 on its own base: one ADDITION, not a
 * removal. `public.apply_okx_archive_rebuild(uuid, jsonb, jsonb, jsonb)` enters the chain via
 * forward migration 20261026120000_okx_archive_rebuild.sql. MEASURED by
 * `node scripts/baseline-content-drift-check.mjs` on this tree: `functions compared 131 — MATCH
 * 127, DRIFT 3, SNAPSHOT_MISSING 1`. The one SNAPSHOT_MISSING finding is
 * `apply_okx_archive_rebuild/4`, whose migration is not on PROD yet (recorded as a dated
 * `snapshot-only` row in NAME_SET_RATCHET in scripts/dump-sql-functions.ts, cleared by the
 * re-dump taken after the apply). The drift-allowlist test read `the real corpus now compares
 * 131 function(s) but COMPARED_FLOOR is pinned at 130` first. Raising this floor records the
 * function joining the corpus; it does NOT suppress that finding.
 * MERGE 2026-10-15 (Phase 167.1.2.2.2.1 OKXHISTORY merged with origin/main 8dca598c5): both moves
 * above went 130 -> 131 from the same base, each adding a different function. MEASURED by
 * `node scripts/baseline-content-drift-check.mjs` on the merged tree: `functions compared 132 —
 * MATCH 128, DRIFT 3, SNAPSHOT_MISSING 1`; the one SNAPSHOT_MISSING is `apply_okx_archive_rebuild/4`
 * (main's `_fan_in_lock_rows/2` cleared with its re-dump), so the floor moves 131 -> 132.
 *
 * MOVED 2026-10-22 (Phase 167.2.1.1.2 ACCTREBUILD plan 05), 132 -> 133: one ADDITION, not a removal.
 * `public.replace_allocator_equity_snapshots_window(uuid, jsonb, integer, date)` enters the chain via
 * forward migration 20261028120000_replace_allocator_equity_snapshots_window.sql. MEASURED by
 * `node scripts/baseline-content-drift-check.mjs` on this tree: `functions compared 133 — MATCH 129,
 * DRIFT 3, SNAPSHOT_MISSING 1`. The one SNAPSHOT_MISSING finding is
 * `replace_allocator_equity_snapshots_window/4`, whose migration is not on PROD yet (recorded as a
 * dated `snapshot-only` row in NAME_SET_RATCHET in scripts/dump-sql-functions.ts, cleared by the
 * re-dump taken after the apply); the finding is EXPECTED until that re-dump. Raising this floor
 * records the function joining the corpus; it does NOT suppress that finding.
 *
 * MOVED 2026-10-26 (Phase 167.2.1.1.1 NAVMTM plan 02), 133 -> 134: one ADDITION, not a removal.
 * `public.enforce_api_key_nav_marks_owner_coherence()` enters the chain via forward migration
 * 20261029120000_api_key_nav_marks.sql. MEASURED by `node scripts/baseline-content-drift-check.mjs`
 * on this tree: `functions compared 134 — MATCH 130, DRIFT 3, SNAPSHOT_MISSING 1`. The one
 * SNAPSHOT_MISSING finding is `enforce_api_key_nav_marks_owner_coherence/0`, whose migration is not
 * on PROD yet (recorded as a dated `snapshot-only` row in NAME_SET_RATCHET in
 * scripts/dump-sql-functions.ts, cleared by the re-dump taken after the apply); the finding is
 * EXPECTED until that re-dump. Raising this floor records the function joining the corpus; it does
 * NOT suppress that finding.
 *
 * MOVED 2026-10-31 (Phase 176 LEGACYRETIRE plan 02), 134 -> 136: two ADDITIONS, not a removal.
 * `public.derived_account_return_over(uuid, date, integer)` and
 * `public.reset_holding_bridge_outcomes_to_derived_basis()` enter the chain via forward migration
 * 20261102120000_bridge_outcome_holding_branch_derived.sql. MEASURED by
 * `node scripts/baseline-content-drift-check.mjs` on this tree: `functions compared 136 — MATCH 130,
 * DRIFT 4, SNAPSHOT_MISSING 2`. The two SNAPSHOT_MISSING findings are
 * `derived_account_return_over/3` and `reset_holding_bridge_outcomes_to_derived_basis/0`, whose
 * migration is not on PROD yet (recorded as dated `snapshot-only` rows in NAME_SET_RATCHET in
 * scripts/dump-sql-functions.ts, cleared by the re-dump taken after the apply). The one new DRIFT
 * finding is `compute_bridge_outcome_deltas/0`, which the same migration re-bases: the committed
 * dump still carries the per-symbol body. All three are EXPECTED until that re-dump. Raising this
 * floor records the functions joining the corpus; it does NOT suppress any finding.
 *
 * LOWERED 2026-11-02 (Phase 176 LEGACYRETIRE plan 13, D-02), 136 -> 132: four REMOVALS, not a parser
 * blindness. Migration 20261104120000_drop_allocator_equity_snapshots.sql drops
 * `public.replace_allocator_equity_snapshots(uuid, jsonb, integer)`,
 * `public.replace_allocator_equity_snapshots_window(uuid, jsonb, integer, date)`,
 * `public.extract_symbol_value_at(uuid, text, date)` and
 * `public.enqueue_refresh_allocator_equity_for_all()` together with the legacy equity table, so the
 * four snapshot files in supabase/schema/functions/ are gone and the chain side loses four
 * comparable functions (they stay in the committed dump until the post-apply re-dump, recorded as
 * four dated `baseline-only` rows in NAME_SET_RATCHET in scripts/dump-sql-functions.ts). MEASURED by
 * `node scripts/baseline-content-drift-check.mjs` on this tree: `functions compared 132 — MATCH 128,
 * DRIFT 4, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`, and the ratchet read `only 132
 * function(s) were compared, below the pinned COMPARED_FLOOR of 136` first. The one finding that is
 * not an allowlisted row is `DRIFT delete_allocator_api_key/2`, which the same migration re-bases
 * (the committed dump still carries the body with the last-key snapshot DELETE); it is EXPECTED until
 * the re-dump taken after the PROD apply, and no allowlist row was added for it.
 *
 * MOVED 2026-11-04 (Phase 191 REFUSALRACE plan 02), 132 -> 134: two ADDITIONS, not a parser
 * gain. `public.mark_compute_job_kept_figures(uuid)` and
 * `public.retract_ledger_refresh_marker(uuid, text)` enter the chain via forward migration
 * 20261106120000_refusalrace_metadata_merge_rpcs.sql. MEASURED by
 * `node scripts/baseline-content-drift-check.mjs` on this tree: `functions compared 134 - MATCH 129,
 * DRIFT 3, SNAPSHOT_MISSING 2, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`, `findings 2`. The two
 * SNAPSHOT_MISSING findings are `mark_compute_job_kept_figures/1` and
 * `retract_ledger_refresh_marker/2`, whose migration is not on PROD yet (recorded as dated
 * `snapshot-only` rows in NAME_SET_RATCHET in scripts/dump-sql-functions.ts, cleared by the re-dump
 * taken after the apply); both are EXPECTED until that re-dump, and NO allowlist row was added for
 * either. Raising this floor records the functions joining the corpus; it does NOT suppress any
 * finding.
 *
 * MOVED 2026-11-14 (Phase 211 SYNCJOBS plan 03), 134 -> 135: one ADDITION, not a parser gain.
 * `public._record_enqueue_dedup(uuid, text, jsonb, uuid[])` enters the chain via forward migration
 * 20261114130000_enqueue_dedup_record_retract.sql. MEASURED by
 * `node scripts/baseline-content-drift-check.mjs` on this tree: `functions compared 135 - MATCH 129,
 * DRIFT 5, SNAPSHOT_MISSING 1, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`, `findings 3`. The one
 * SNAPSHOT_MISSING finding is `_record_enqueue_dedup/4`, whose migration is not on PROD yet
 * (recorded as a dated `snapshot-only` row in NAME_SET_RATCHET in scripts/dump-sql-functions.ts,
 * cleared by the re-dump taken after the apply). The same migration re-bases both overloads of
 * `_enqueue_compute_job_internal`, so `DRIFT _enqueue_compute_job_internal/7` and
 * `DRIFT _enqueue_compute_job_internal/10` (2 differing lines each) are new findings. All three are
 * EXPECTED until that re-dump, and NO allowlist row was added for any of them. Raising this floor
 * records the function joining the corpus; it does NOT suppress any finding.
 *
 * MOVED 2026-11-17 (Phase 155.1 SERVERCLOCK plan 05), 135 -> 136: one ADDITION, not a parser gain.
 * `public.enforce_mt5_server_clock_readings_write_once()` enters the chain via forward migration
 * 20261117120000_mt5_server_clock_readings.sql. MEASURED by
 * `node scripts/baseline-content-drift-check.mjs` on this tree: `functions compared 136 - MATCH 132,
 * DRIFT 3, SNAPSHOT_MISSING 1, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`, `findings 1`. The one
 * SNAPSHOT_MISSING finding is `enforce_mt5_server_clock_readings_write_once/0`, whose migration is
 * not on PROD yet (recorded as a dated `snapshot-only` row in NAME_SET_RATCHET in
 * scripts/dump-sql-functions.ts, cleared by the re-dump taken after the apply). It is EXPECTED until
 * that re-dump, and NO allowlist row was added for it. Raising this floor records the function
 * joining the corpus; it does NOT suppress any finding.
 *
 * MOVED 2026-11-19 (Phase 219 ACCOUNTEMAIL plan 03), 136 -> 137: one ADDITION, not a parser gain.
 * `public.sync_profile_email_from_auth()` enters the chain via forward migration
 * 20261119120000_sync_profile_email_from_auth.sql. MEASURED by
 * `node scripts/baseline-content-drift-check.mjs` on this tree: `functions compared 137 - MATCH 133,
 * DRIFT 3, SNAPSHOT_MISSING 1, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`, `findings 1`. The one
 * SNAPSHOT_MISSING finding is `sync_profile_email_from_auth/0`, whose migration is not on PROD yet
 * (recorded as a dated `snapshot-only` row in NAME_SET_RATCHET in scripts/dump-sql-functions.ts,
 * cleared by the re-dump taken after the apply). It is EXPECTED until that re-dump, and NO
 * allowlist row was added for it. Raising this floor records the function joining the corpus; it
 * does NOT suppress any finding.
 *
 * MOVED 2026-11-20 (Phase 219 ACCOUNTEMAIL gap closure plan 08), 137 -> 138: one ADDITION, not a
 * parser gain. `public.auth_user_has_password(uuid)` enters the chain via forward migration
 * 20261120120000_auth_user_has_password.sql. MEASURED by
 * `node scripts/baseline-content-drift-check.mjs` on this tree: `functions compared 138 - MATCH 133,
 * DRIFT 3, SNAPSHOT_MISSING 2, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`, `findings 2`. The two
 * SNAPSHOT_MISSING findings are `auth_user_has_password/1` and `sync_profile_email_from_auth/0`,
 * whose migrations are not on PROD yet (each recorded as a dated `snapshot-only` row in
 * NAME_SET_RATCHET in scripts/dump-sql-functions.ts, cleared by the re-dump taken after the apply).
 * They are EXPECTED until that re-dump, and NO allowlist row was added for either. Raising this
 * floor records the function joining the corpus; it does NOT suppress any finding.
 *
 * MOVED 2026-11-23 (Phase 225 ONEACCOUNTONCE plan 04), 138 -> 139: one ADDITION, not a parser
 * gain. `public.swap_account_slot(uuid, uuid, text, text)` enters the chain via forward migration
 * 20261123180100_swap_account_slot.sql. MEASURED by `node scripts/baseline-content-drift-check.mjs`
 * on this tree: `functions compared 139 - MATCH 134, DRIFT 4, SNAPSHOT_MISSING 1, SNAPSHOT_ONLY 0,
 * UNCOMPARABLE 0`, `findings 2`. The SNAPSHOT_MISSING finding is `swap_account_slot/4`, whose
 * migration is not on PROD yet (recorded as a dated `snapshot-only` row in NAME_SET_RATCHET in
 * scripts/dump-sql-functions.ts, cleared by the re-dump taken after the apply). It is EXPECTED until
 * that re-dump, and NO allowlist row was added for it. Raising this floor records the function
 * joining the corpus; it does NOT suppress any finding.
 *
 * MOVED 2026-11-24 (Phase 227 JOBLEDGER plan 10), 138 -> 143: five ADDITIONS, not a parser gain.
 * `public.record_compute_job_attempt_error(uuid, text, text, text)`, `public.renew_compute_job_claims(...)`,
 * `public.record_reconcile_readmit_exhaustions()`, `public.first_hop_enqueue_sweep()` and
 * `public.record_orphan_reaped_attempt()` enter the chain via the phase's forward migrations
 * 20261124120000 to 20261124120600. MEASURED by `node scripts/baseline-content-drift-check.mjs` on
 * this tree: `functions compared 143 - MATCH 131, DRIFT 7, SNAPSHOT_MISSING 5, SNAPSHOT_ONLY 0,
 * UNCOMPARABLE 0`, `findings 9`. The five SNAPSHOT_MISSING findings are the five new functions,
 * whose migrations are not on PROD yet (each recorded as a dated `snapshot-only` row in
 * NAME_SET_RATCHET in scripts/dump-sql-functions.ts, cleared by the re-dump taken after the apply).
 * The four new DRIFT findings are functions the same migrations re-base, where the committed dump
 * still carries the old body: `enqueue_poll_positions_for_all_strategies/0`,
 * `mark_compute_job_failed/4`, `reclaim_stuck_compute_jobs/1` and `reset_stalled_compute_jobs/2`.
 * All nine are EXPECTED until that re-dump, and NO allowlist row was added for any of them. Raising
 * this floor records the functions joining the corpus; it does NOT suppress any finding.
 * MERGED 2026-11-24: Phase 227 (+5 functions on its branch, 138 -> 143) onto origin/main at 139 (Phase 225, +1): 144.
 *
 * MOVED 2026-11-25 (Phase 230 MT5NIGHTLY plan 06), 144 -> 147: three ADDITIONS, not a parser gain.
 * `public.acquire_mt5_terminal_lease(...)`, `public.renew_mt5_terminal_lease(...)` and
 * `public.release_mt5_terminal_lease(...)` enter the chain via forward migration
 * 20261126140000_mt5_terminal_lease.sql. MEASURED by `node scripts/baseline-content-drift-check.mjs`
 * on this tree: `functions compared 147 - MATCH 140, DRIFT 4, SNAPSHOT_MISSING 3, SNAPSHOT_ONLY 0,
 * UNCOMPARABLE 0`, `findings 4`. The three SNAPSHOT_MISSING findings are the three new functions,
 * whose migration is not on PROD yet (each recorded as a dated `snapshot-only` row in
 * NAME_SET_RATCHET in scripts/dump-sql-functions.ts, cleared by the re-dump taken after the apply).
 * They are EXPECTED until that re-dump, and NO allowlist row was added for any of them. The one
 * DRIFT finding, `commit_scenario_batch/5`, is not this phase's: it is the Phase 225 re-base
 * already on origin/main. Raising this floor records the functions joining the corpus; it does NOT
 * suppress any finding.
 *
 * MOVED 2026-11-26 (Phase 253 BINANCECURSOR, merge with Phase 230 on origin/main), 147 -> 148: one ADDITION,
 * `public.set_strategy_fills_reread_bound(uuid, uuid, uuid, uuid, timestamptz, timestamptz)`, via forward
 * migration 20261126150000_strategy_fills_reread_bound.sql (a SNAPSHOT_MISSING finding until the post-apply
 * re-dump, recorded as a `snapshot-only` row in NAME_SET_RATCHET). 147 is Phase 230's three lease functions
 * on top of 144; this phase adds the one more. Raising this floor does NOT suppress any finding.
 *
 * MOVED 2026-11-27 (Phase 243 DBBACKSTOP, plan 05), 148 -> 150: two ADDITIONS, not a parser gain.
 * `public.insert_api_key(...)` and `public.enforce_api_keys_user_id_immutable()` enter the chain via forward
 * migration 20261127120100_insert_api_key_rpc_and_user_id_immutable.sql. MEASURED by
 * `node scripts/baseline-content-drift-check.mjs` on this tree: `functions compared 150 - MATCH 145, DRIFT 3,
 * SNAPSHOT_MISSING 2, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`, `findings 2`. The two SNAPSHOT_MISSING findings are
 * exactly `insert_api_key/12` and `enforce_api_keys_user_id_immutable/0`, whose migration is not on PROD yet
 * (each recorded as a dated `snapshot-only` row in NAME_SET_RATCHET in scripts/dump-sql-functions.ts). They
 * are EXPECTED until the re-dump of supabase/schema/baseline.sql taken after PR-A's apply, and NO allowlist
 * row was added for either; the CI baseline-content-drift step is red with exactly those two findings until
 * then, and any other finding is a defect. Raising this floor records the functions joining the corpus; it
 * does NOT suppress any finding.
 *
 * MOVED 2026-11-27 (Phase 243 DBBACKSTOP, plan 10), 150 -> 151: one ADDITION, not a parser gain.
 * `public.enforce_api_keys_insert_writer_fence()` enters the chain via forward migration
 * 20261127220100_api_keys_insert_fence.sql. MEASURED by `node scripts/baseline-content-drift-check.mjs` on
 * this tree: `functions compared 151 - MATCH 147, DRIFT 3, SNAPSHOT_MISSING 1, SNAPSHOT_ONLY 0,
 * UNCOMPARABLE 0`, `findings 1`. The one SNAPSHOT_MISSING finding is exactly
 * `enforce_api_keys_insert_writer_fence/0`, whose migration is not on PROD yet (recorded as a dated
 * `snapshot-only` row in NAME_SET_RATCHET in scripts/dump-sql-functions.ts). It is EXPECTED until the re-dump
 * of supabase/schema/baseline.sql taken after PR-C's apply, and NO allowlist row was added for it; the CI
 * baseline-content-drift step is red with exactly that one finding until then, and any other finding is a
 * defect. Plan 05's two SNAPSHOT_MISSING findings are already cleared (that re-dump landed as v0.133.105.1).
 * Raising this floor records the function joining the corpus; it does NOT suppress any finding.
 * MOVED 2026-11-28 (Phase 257 SEEDHOLD, plan 02, re-based on Phase 243 plan 10), 151 -> 152: one ADDITION, not a parser gain.
 * `public.set_compute_job_seed_hold(uuid, uuid, bigint)` enters the chain via forward migration
 * 20261128120000_compute_job_seed_hold.sql. MEASURED by `node scripts/baseline-content-drift-check.mjs`
 * on this tree after the merge of origin/main: `functions compared 152 - MATCH 148, DRIFT 3, SNAPSHOT_MISSING 1,
 * SNAPSHOT_ONLY 0, UNCOMPARABLE 0`, `findings 1`. The one SNAPSHOT_MISSING finding is `set_compute_job_seed_hold/3`,
 * whose migration is not on PROD yet (recorded as a dated `snapshot-only` row in NAME_SET_RATCHET in
 * scripts/dump-sql-functions.ts, cleared by the re-dump taken after the apply). It is EXPECTED until
 * that re-dump, and NO allowlist row was added for it; any other finding is a defect. Raising this
 * floor records the function joining the corpus; it does NOT suppress any finding.
 *
 * LOWERED 2026-11-28 (Phase 224 DEADLEFTOVERS PR-2, DEAD-01 and DEAD-04), 152 -> 150: two REMOVALS, not a
 * parser blindness. Migration 20261128210000_deadleftovers_drop.sql drops
 * `public.get_admin_compute_jobs(integer, integer, text, text, text)` and
 * `public.backfill_api_keys_history_reconstructed_at()`, so their two snapshot files in
 * supabase/schema/functions/ are gone and the chain side loses two comparable functions (both stay in
 * the committed dump until the post-apply re-dump, recorded as two dated `baseline-only` rows in
 * NAME_SET_RATCHET in scripts/dump-sql-functions.ts). MEASURED by
 * `node scripts/baseline-content-drift-check.mjs` on this tree: `functions compared 150 - MATCH 146,
 * DRIFT 4, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`, `allowlisted rows 3`, `findings 1`, and
 * the ratchet read `only 150 function(s) were compared, below the pinned COMPARED_FLOOR of 152` first
 * (151 after the first drop, 150 after the second). Of the four DRIFT rows, three are the existing
 * allowlisted ones (check_fan_in_ready/1, reject_sentinel_writes/0, retention_delete_guard/0). The
 * fourth is first_hop_enqueue_sweep/0, the one expected finding: migration 20261128210000 rewrites the
 * sweep body (INT-01), so the chain disagrees with the committed baseline.sql until the post-apply
 * re-dump, and NO allowlist row was added for it. (An earlier reading in this comment, MATCH 147,
 * DRIFT 3, omitted that fourth row and was wrong.)
 *
 * MOVED 2026-12-07 (Phase 280 PROBER, plan 04), 150 -> 151: one ADDITION, not a parser gain.
 * `public.prod_prober_dispatch()` enters the chain via forward migration
 * 20261207120000_prod_prober_dispatch.sql. MEASURED by `node scripts/baseline-content-drift-check.mjs`
 * on this tree: `functions compared 151 - MATCH 147, DRIFT 3, SNAPSHOT_MISSING 1, SNAPSHOT_ONLY 0,
 * UNCOMPARABLE 0`, `allowlisted rows 3`, `findings 1`. The one SNAPSHOT_MISSING finding is
 * `prod_prober_dispatch/0`, whose migration is not on PROD yet (recorded as a dated `snapshot-only`
 * row in NAME_SET_RATCHET in scripts/dump-sql-functions.ts, cleared by the re-dump taken after the
 * apply). It is EXPECTED until that re-dump, and NO allowlist row was added for it; any other
 * finding is a defect. Raising this floor records the function joining the corpus; it does NOT
 * suppress any finding.
 *
 * MOVED 2026-12-09 (Phase 269 RECOMPUTE, plan 01), 151 -> 153: two ADDITIONS, not a parser gain.
 * `public.capture_refresh_snapshot(uuid, uuid)` and `public.restore_refresh_snapshot(uuid, uuid)`
 * enter the chain via forward migration 20261209150000_refresh_snapshot.sql. MEASURED by
 * `node scripts/baseline-content-drift-check.mjs` on this tree: `functions compared 153 - MATCH 148,
 * DRIFT 3, SNAPSHOT_MISSING 2, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`, `allowlisted rows 3`, `findings 2`. The
 * two SNAPSHOT_MISSING findings are `capture_refresh_snapshot/2` and `restore_refresh_snapshot/2`,
 * whose migration is not on PROD yet (recorded as two dated `snapshot-only` rows in NAME_SET_RATCHET
 * in scripts/dump-sql-functions.ts, cleared by the re-dump taken after the apply). They are EXPECTED
 * until that re-dump, and NO allowlist row was added for either; any other finding is a defect.
 * Raising this floor records the functions joining the corpus; it does NOT suppress any finding.
 *
 * MOVED 2026-12-10 (Phase 273 SYNCFAULTS, plan 01), 153 -> 154 (re-based onto Phase 269 RECOMPUTE's 153): one ADDITION, not a parser gain.
 * `public.clear_compute_job_seed_hold(uuid, uuid, bigint)` enters the chain via forward migration
 * 20261210120000_clear_compute_job_seed_hold.sql. MEASURED by `node scripts/baseline-content-drift-check.mjs`
 * on this tree: `functions compared 154 - MATCH 150, DRIFT 3, SNAPSHOT_MISSING 1, SNAPSHOT_ONLY 0,
 * UNCOMPARABLE 0`, `findings 0`, `awaiting-redump 1`. The one awaiting row is
 * `clear_compute_job_seed_hold/3`, whose migration the dump does not carry yet (Phase 279: a
 * migration the dump does not carry is not drift; also recorded as a dated `snapshot-only` row in
 * NAME_SET_RATCHET in scripts/dump-sql-functions.ts, cleared by the re-dump taken after the
 * apply). NO allowlist row was added for it. The two Phase 269 functions above are carried by the
 * re-dump v0.133.156.1 and now read MATCH (their two NAME_SET_RATCHET rows are deleted). Raising
 * this floor records the function joining the corpus; it does NOT suppress any finding.
 *
 * MOVED 2026-12-20 (Phase 297 DOLLARREAD), 154 -> 155: one ADDITION, not a parser gain.
 * `public.read_strategy_dollar_figures(uuid[])` enters the chain via forward migration
 * 20261220120000_read_strategy_dollar_figures.sql. MEASURED by `node scripts/baseline-content-drift-check.mjs`
 * on this tree: `functions compared 155 - MATCH 151, DRIFT 3, SNAPSHOT_MISSING 1, SNAPSHOT_ONLY 0,
 * UNCOMPARABLE 0`, `findings 0`, `awaiting-redump 1`. The one awaiting row is
 * `read_strategy_dollar_figures/1`, whose migration the dump does not carry yet (a migration the dump
 * does not carry is not drift; cleared by the re-dump taken after the apply). NO allowlist row was
 * added for it. Raising this floor records the function joining the corpus; it does NOT suppress any
 * finding.
 *
 * MOVED 2026-12-21 (Phase 294 KEYREMOVAL, plan 07), 155 -> 160: five ADDITIONS, not a parser gain.
 * `public._enqueue_lifecycle_recompute(text, uuid)`, `public._tombstone_api_key(uuid, text)`,
 * `public._api_key_feeds_strategy(uuid)`, `public._api_key_has_history(uuid)` and
 * `public.get_allocator_recompute_state()` enter the chain via forward migration
 * 20261221120000_key_lifecycle_tombstone.sql. MEASURED by `node scripts/baseline-content-drift-check.mjs`
 * on this tree: `functions compared 160 - MATCH 144, DRIFT 11, SNAPSHOT_MISSING 5, SNAPSHOT_ONLY 0,
 * UNCOMPARABLE 0`, `allowlisted rows 3`, `findings 0`, `awaiting-redump 13`. The five SNAPSHOT_MISSING
 * rows are the five new functions and eight of the DRIFT rows are the eight bodies the same migration
 * re-bases (disconnect_allocator_api_key/2, delete_allocator_api_key/3, reconnect_allocator_api_key/1,
 * check_strategy_api_key_ownership/0, enforce_strategy_keys_owner_coherence/0,
 * delete_api_key_if_unreferenced/1, cleanup_abandoned_wizard_drafts/0, sanitize_user/1); the other three
 * DRIFT rows are the existing allowlisted ones. All thirteen read as awaiting-redump because the dump does
 * not carry the migration yet (also recorded as five dated `snapshot-only` rows in NAME_SET_RATCHET in
 * scripts/dump-sql-functions.ts, cleared by the re-dump taken after the apply). NO allowlist row was added
 * for any of them. Raising this floor records the functions joining the corpus; it does NOT suppress any
 * finding.
 * MOVED 2026-12-23 (Phase 305 ACCESSLOCK, PR-2), 161 -> 164: three ADDITIONS, not a parser gain.
 * `is_intro_requester_of_caller(uuid)` and `guard_strategy_reference()` enter via 20261223030000,
 * `clear_verification_credentials()` via 20261223040000. MEASURED by `node scripts/baseline-content-drift-check.mjs`
 * on this tree: `functions compared 164 - MATCH 157, DRIFT 4, SNAPSHOT_MISSING 3, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`,
 * `findings 0`, `awaiting-redump 3` (the three). NO allowlist row was added.
 * MOVED 2026-12-22 (Phase 303 ERASEBOOK), 160 -> 161: one ADDITION, not a parser gain.
 * `public.drop_erased_allocator_write()` enters the chain via forward migration
 * 20261222230000_sanitize_user_erases_derived_book.sql. MEASURED by `node scripts/baseline-content-drift-check.mjs`
 * on this tree: `functions compared 161 - MATCH 156, DRIFT 4, SNAPSHOT_MISSING 1, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`, `allowlisted rows 3`, `findings 0`, `awaiting-redump 2`. The SNAPSHOT_MISSING row is the new
 * function and the added DRIFT row is sanitize_user/1, which the same migration re-bases; both read as
 * awaiting-redump (also one dated `snapshot-only` row in NAME_SET_RATCHET in scripts/dump-sql-functions.ts, cleared by
 * the re-dump taken after the apply). NO allowlist row was added.
 *
 * RAISED 164 -> 165 2026-12-23 (Phase 294 KEYREMOVAL, migration
 * 20261224055000_draft_sweep_spares_submitted_and_older_key.sql): one function was really added,
 * the trigger function `stamp_strategy_draft_edit`. It is not on PROD yet (recorded as a dated
 * `snapshot-only` row in NAME_SET_RATCHET in scripts/dump-sql-functions.ts, cleared by the re-dump).
 *
 * RAISED 165 -> 167 2026-12-23 (Phase 305 ACCESSLOCK, migrations 20261224056010 and
 * 20261224056020): two ADDITIONS, the trigger functions `guard_reviewed_strategy_columns` and
 * `require_approved_caller`. Not on PROD yet (two dated `snapshot-only` rows in NAME_SET_RATCHET).
 *
 * RAISED 167 -> 168 2026-12-23 (Phase 305 ACCESSLOCK, migration 20261224056040): one ADDITION, the trigger
 * function `stamp_strategy_review_version` (a dated `snapshot-only` row in NAME_SET_RATCHET).
 *
 * RAISED 168 -> 169 2026-12-24 (Phase 305 ACCESSLOCK, migration 20261224056800): one ADDITION, the trigger
 * function `guard_upload_label` (a dated `snapshot-only` row in NAME_SET_RATCHET).
 *
 * RAISED 169 -> 170 2026-12-31 (Phase 305 ACCESSLOCK, migration 20261224058800): one ADDITION, the function
 * `clear_erased_log_details` (a dated `snapshot-only` row in NAME_SET_RATCHET).
 * RAISED 170 -> 171 2026-12-31 (Phase 308 TRUEPANELS, migration 20261224058900): one ADDITION, the trigger
 * function `drop_erased_strategy_write` (a dated `snapshot-only` row in NAME_SET_RATCHET).
 */
export const COMPARED_FLOOR = 171;
export const CHAIN_DIR = "supabase/schema/functions";

/**
 * The self-test's declared assertion count. A deleted, skipped or added arm that
 * does not move this fails loud: a shrinking self-test that still says OK is the
 * defect (the sibling `check-baseline-currency.mjs` declares its own).
 */
export const EXPECTED_ASSERTIONS = 67;

/** Statuses that are a FINDING unless a row pins them exactly. */
export const FINDABLE_STATUSES = ["DRIFT", "SNAPSHOT_MISSING", "SNAPSHOT_ONLY"];

/** `-- source migration: <basename>` at a line start; split captures the basename. */
const SOURCE_HEADER_RE = /^-- source migration:[ \t]*(\S+)[ \t]*$/m;

/** A sha256 hex digest as `normalizedHash()` renders it. */
const HASH_RE = /^[0-9a-f]{64}$/;
/** `capturedAt` must be a real ISO calendar date — "recently" is not a date. */
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
/** A reason must actually say something; a one-word reason is a mute button. */
const MIN_REASON_LEN = 60;

/**
 * The finding registry. `src/__tests__/baseline-content-drift-allowlist.test.ts`
 * pins this id set EXACTLY, so adding a kind without an arm reds the suite.
 */
export const FINDING_KINDS = [
  {
    id: "content-drift",
    title: "a function body disagrees between the committed baseline and the chain",
  },
  {
    id: "allowlist-hash-moved",
    title: "an allowlisted function drifted DIFFERENTLY from the pinned pair",
  },
  {
    id: "allowlist-stale",
    title: "an allowlisted row no longer describes a real disagreement — delete it",
  },
  {
    id: "allowlist-malformed",
    title: "an allowlist row is missing a field the ratchet depends on",
  },
];

/**
 * ── THE DATED RATCHET ──────────────────────────────────────────────────────
 *
 * ⚠️ SUPERSEDED 2026-09-07 by the PROD REGENERATION. The prior reading — taken
 * at commit `415e0a6c` against the 2026-08-29 dump — was **114 MATCH, 6 DRIFT,
 * 2 SNAPSHOT_MISSING, 0 SNAPSHOT_ONLY, 0 UNCOMPARABLE**, and it is kept here as
 * dated lineage, not as the current census.
 *
 * MEASURED 2026-09-07 after `supabase db dump --linked` re-took
 * `supabase/schema/baseline.sql` from PROD (119 -> 121 distinct function names):
 * **119 MATCH, 3 DRIFT, 0 SNAPSHOT_MISSING, 0 SNAPSHOT_ONLY, 0 UNCOMPARABLE**
 * over 122 compared functions. FIVE rows went MATCH and were DELETED, which is
 * the only direction this list is allowed to move.
 *
 * ⛔ THE THREE SURVIVORS ARE NOT WHAT THEY SAID THEY WERE. Every one of the
 * eight original rows carried `clearedBy: "A regeneration of
 * supabase/schema/baseline.sql from PROD"`. That regeneration has now HAPPENED,
 * and these three rows' `snapshotHash` values did not move by a single bit —
 * PROD's bodies were never stale. So the shared diagnosis ("the dump is the
 * stale side, the chain is the current truth") was FALSE for them, and each
 * row's `reason` now records what was actually measured instead: PROD runs an
 * EARLIER revision of the body than the migration chain renders. That is a
 * PROD-vs-REPO divergence of the DRIFT-04 family, tracked as DRIFT-06 in
 * TODOS.md, and a further regeneration will never clear it.
 *
 * Every row pins `snapshotHash` + `candidateHash` + `nargs` + `hunks`. `hunks`
 * is implied by the two hashes (it is a pure function of the two bodies), so
 * checking it can never false-fail independently — it is there to catch a
 * hand-edited row, not to add a second ratchet.
 *
 * `snapshotHash: null` is legal ONLY for `SNAPSHOT_MISSING`, where the
 * committed dump structurally has no body to hash; `candidateHash: null` only
 * for `SNAPSHOT_ONLY`. Any other null is `allowlist-malformed`.
 *
 * ⛔ THIS LIST MAY ONLY SHRINK.
 *
 * ⭐ FOUNDER DECISION 2026-09-19 — ALL THREE ROWS ARE RETAINED DELIBERATELY AND
 * ARE NOT PENDING WORK. Read this before opening an investigation into them.
 *
 * All three were measured against PRODUCTION on 2026-09-19 (read-only
 * `pg_get_functiondef`, after the `COMMENT ON DATABASE` marker query confirmed
 * PROD) and every one is BEHAVIOURALLY IDENTICAL to what the chain renders. The
 * divergence is `RAISE` wording in two rows and a written-but-never-read local
 * in the third. The cause is settled: all three defining migrations arrived in
 * ONE backfill commit, `eaaed7e0` (2026-05-15), which reconstructed functions
 * that already existed in PROD and wrote them slightly richer than reality.
 *
 * Three options were weighed and (c) was chosen:
 *   (a) re-base the migration text onto what PROD runs — no PROD write, but
 *       these files are what the chain RENDERS and this gate and baseline.sql
 *       compare against that render, so it moves the subject they measure;
 *   (b) write PROD to match the files — REJECTED: that migration would lengthen
 *       three error strings and add a variable nothing reads;
 *   (c) ⭐ CHOSEN — leave the bodies alone and keep these rows, accurately
 *       described. Nothing is broken; the guards behave identically.
 *
 * ⛔ So these rows are EXPECTED to persist. Their `clearedBy` text describes what
 * WOULD clear them, not an outstanding task. Do not delete them to green a gate,
 * do not write PROD to clear them, and do not re-open Phase 164.10 — it was
 * CLOSED by this decision. Reconsider only if these rows start costing attention
 * again, in which case (a) is the route and its blast radius is the work.
 */
export const CONTENT_DRIFT_ALLOWLIST = [
  {
    function: "check_fan_in_ready",
    nargs: 1,
    status: "DRIFT",
    snapshotHash: "29bbdf0ffb42247be96a43d88ae495a713fdd4b1dfc30f24bdf3e8f21eed759c",
    candidateHash: "ca20a5cf99d8239653bb169487347a54edc1ce58c2cecdb73694fedcd6e7018f",
    hunks: 5,
    capturedAt: "2026-09-07",
    clearedBy:
      "PROD and the migration chain agreeing on this body — which a regeneration of " +
      "supabase/schema/baseline.sql CANNOT deliver, because the regeneration of 2026-09-07 was " +
      "taken and this row's snapshotHash did not move by a single bit. Clearing it needs the " +
      "20260510180226 body to actually reach the live catalogue, or the repo's migration text to " +
      "be re-based onto what PROD really runs. " +
      "⛔ CORRECTED 2026-09-19: only the SECOND is a founder-gated act on PROD, and it is NOT " +
      "warranted — see the reason field. Re-basing the repo text onto what PROD runs is a " +
      "repo-side edit with NO production write, and it is the cheaper of the two by a wide " +
      "margin. ⚠️ It is still not free: these migration files are what the chain RENDERS, and " +
      "baseline.sql and the drift gates compare against that render, so re-basing moves the " +
      "subject every one of them measures. Scope that blast radius before doing it.",
    reason:
      "⚠️ RE-MEASURED 2026-09-07 against a FRESHLY REGENERATED PROD dump, and the row's original " +
      "diagnosis was WRONG. It read 'the committed dump was taken from PROD on 2026-08-29; the " +
      "chain has since been re-rendered from migrations that redefine this body' — i.e. the dump " +
      "is stale. It is not. The new dump's normalized body hashes to the SAME snapshotHash as the " +
      "old one, so PROD never moved; only two migrations ever define this function " +
      "(20260411144407, then 20260510180226) and PROD is running the EARLIER of the two. " +
      "⛔ CORRECTED 2026-09-19 — THIS ROW SAID 'the difference is executable, not cosmetic' AND " +
      "THAT WAS FALSE. Measured by reading PROD directly (pg_get_functiondef, read-only, after " +
      "the COMMENT ON DATABASE marker query confirmed PRODUCTION), not from a dump and not from " +
      "dates. The chain DOES declare `v_row_found BOOLEAN` and PROD does NOT — that half is " +
      "true, and it is where the 'executable' reading came from. But `v_row_found` is WRITTEN " +
      "AND NEVER READ: the very next statement branches on `IF NOT FOUND`, plpgsql's BUILT-IN, " +
      "and no later line in the body references the variable. The 'no parent row' vs 'a parent " +
      "row of NULLs' distinction is carried by FOUND plus the separate `IF v_parent_ids IS NULL` " +
      "guard, BOTH of which PROD has, identically. Every remaining branch — the array_length " +
      "leaf case, the unready COUNT, the RAISE NOTICE and its wording — matches. ⭐ So the body " +
      "is BEHAVIOURALLY IDENTICAL and the drift is cosmetic, exactly like the other two rows in " +
      "this list. A dead local is precisely the shape that reads as executable drift in a text " +
      "diff and is not one, which is the argument for measuring bodies over diffing them. " +
      "⭐ The retro-edit branch is CONFIRMED and has its commit: all three defining migrations " +
      "for this list entered the repo in ONE commit, eaaed7e0 (2026-05-15), 'backfill " +
      "audit-2026-05-07 schema + rename migrations to timestamp convention'. These files are a " +
      "RECONSTRUCTION written after the functions already existed in PROD, written slightly " +
      "richer than what they described. ⛔ DO NOT WRITE PROD TO CLEAR THIS ROW: measured, that " +
      "migration would add a variable nothing reads. Tracked as DRIFT-06 in TODOS.md.",
  },
  {
    function: "reject_sentinel_writes",
    nargs: 0,
    status: "DRIFT",
    snapshotHash: "1fc944f328e55cb80c62f54c16d2a3cd6c9d5f23d56753a2b6110eac341d2e82",
    candidateHash: "0f08c6cab3df4c1f49daa7eeed858b78701a4466cdc55231dd6f12c214ef6d7b",
    hunks: 9,
    capturedAt: "2026-09-07",
    clearedBy:
      "the same act named on check_fan_in_ready above — NOT a baseline regeneration. That was " +
      "performed on 2026-09-07 and left this row's snapshotHash bit-identical.",
    reason:
      "⚠️ RE-MEASURED 2026-09-07 against a FRESHLY REGENERATED PROD dump; the original 'the dump " +
      "side is the stale one' diagnosis is FALSIFIED. snapshotHash is unchanged, so PROD's body " +
      "never moved. Two migrations define this trigger function (20260513073518, then " +
      "20260515114310) and PROD runs the EARLIER one: its three RAISE EXCEPTION messages are the " +
      "short 2026-05-13 wording, while the chain renders the 2026-05-15 wording that adds 'by " +
      "user-originated writes (sentinel reserved for sanitize_user)' and the 'red-team Finding 4' " +
      "citation. The nine hunks are those three messages and the dollar-quote tag; the GUARD " +
      "LOGIC — which sentinel values are refused, on which three tables — is identical on both " +
      "sides, so this is a message-text divergence and not a hole in the guard. Same DRIFT-04 " +
      "family as the row above. Tracked as DRIFT-06 in TODOS.md.",
  },
  {
    function: "retention_delete_guard",
    nargs: 0,
    status: "DRIFT",
    snapshotHash: "99789ed5f10e85069c1f13b45b419b3713f4725963ee62c6ef19c24f11d9ed2d",
    candidateHash: "0cd7a7d0cc3e0843881291cd59cc8daf76a7b359edd593f9ebaf559c1e8f0801",
    hunks: 2,
    capturedAt: "2026-09-07",
    clearedBy:
      "the same act named on check_fan_in_ready above — NOT a baseline regeneration. That was " +
      "performed on 2026-09-07 and left this row's snapshotHash bit-identical.",
    reason:
      "⚠️ RE-MEASURED 2026-09-07 against a FRESHLY REGENERATED PROD dump; the original diagnosis " +
      "is FALSIFIED here too, and this row is the cleanest specimen of the class. Exactly ONE " +
      "migration in the repository defines this function (20260515113853_retention_crons_safe), " +
      "so there is no later revision for PROD to be behind — yet PROD's RAISE message OMITS the " +
      "clause 'This indicates an unbounded DELETE (missing WHERE) — aborting.' that this single " +
      "defining migration contains. A live catalogue cannot lag a migration it is the only " +
      "definition of; the migration FILE was therefore edited after it was applied, which is the " +
      "retro-edit half of the DRIFT-04 family. The 100,000-row ceiling and the abort itself are " +
      "identical on both sides, so the guard's behaviour is unaffected — only its message text. " +
      "Tracked as DRIFT-06 in TODOS.md.",
  },
];

// ───────────────────────────────────────────────────────────────────────────
// Corpus assembly
// ───────────────────────────────────────────────────────────────────────────

/**
 * The chain side, concatenated in an EXPLICIT lexicographic order.
 *
 * The order is spelled with `.sort()` rather than inherited from `readdirSync`
 * or from a shell glob, because both are platform- and locale-dependent and the
 * `used` bookkeeping inside `diffFunctionBodies()` consumes snapshot bodies in
 * candidate order — a different order could pair a different overload and move
 * a pinned hash for no real reason.
 *
 * Returns `{ sql, files, index }` where `index` maps a function name to the
 * repo-relative file it came from, so a finding can name a file a human opens.
 */
export function buildChainSql(absDir) {
  const names = readdirSync(absDir)
    .filter((f) => f.endsWith(".sql"))
    .sort();
  const parts = [];
  const index = new Map();
  const sources = new Map();
  const ambiguous = new Set();
  for (const n of names) {
    const text = readFileSync(join(absDir, n), "utf8");
    parts.push(text);
    index.set(n.slice(0, -4), `${CHAIN_DIR}/${n}`);
    // [pre, basename, segment, basename, segment, ...]: each definition's source is
    // the `-- source migration:` header that precedes it. Text before the first
    // header has no source, and neither has a segment that does not yield exactly
    // one definition: no source means no awaiting verdict (fail closed).
    const pieces = text.split(SOURCE_HEADER_RE);
    for (let i = 1; i + 1 < pieces.length; i += 2) {
      let defs;
      try {
        defs = extractFunctionDefs(pieces[i + 1]);
      } catch (err) {
        // A charset refusal is `checkContentDrift`'s to report, as a named MEASURE_FAIL.
        if (err?.charsetRefusal) continue;
        throw err;
      }
      if (defs.length !== 1) continue;
      const key = `${defs[0].name}/${defs[0].nargs}`;
      if (sources.has(key) && sources.get(key) !== pieces[i]) ambiguous.add(key);
      sources.set(key, pieces[i]);
    }
  }
  for (const key of ambiguous) sources.delete(key);
  return { sql: parts.join("\n"), files: names, index, sources };
}

// ───────────────────────────────────────────────────────────────────────────
// Allowlist validation — the shape cannot degrade into a name list
// ───────────────────────────────────────────────────────────────────────────

/**
 * Refuse a row that cannot carry the ratchet's weight. Runs BEFORE the
 * comparison, so a malformed row fails the gate even on a clean corpus: a row
 * validated only when it happens to be consulted is a row that can rot.
 */
export function validateAllowlist(allowlist) {
  const findings = [];
  const bad = (row, i, message) =>
    findings.push({
      kind: "allowlist-malformed",
      file: "scripts/baseline-content-drift-check.mjs",
      line: 0,
      message: `CONTENT_DRIFT_ALLOWLIST[${i}] (${row?.function ?? "<unnamed>"}): ${message}`,
    });

  const seen = new Set();
  allowlist.forEach((row, i) => {
    if (!row || typeof row !== "object") return bad(row, i, "is not an object.");
    if (typeof row.function !== "string" || row.function.length === 0)
      return bad(row, i, "has no `function` name.");
    if (!FINDABLE_STATUSES.includes(row.status))
      return bad(
        row,
        i,
        `has status ${JSON.stringify(row.status)}; must be one of ${FINDABLE_STATUSES.join("/")}. ` +
          "UNCOMPARABLE and MATCH are deliberately not allowlistable.",
      );
    if (!Number.isInteger(row.nargs) || row.nargs < 0)
      return bad(row, i, "has no integer `nargs` — an overload must be pinned by arity too.");

    // A null hash is legal ONLY on the side the pinned status says is absent.
    const snapMayBeNull = row.status === "SNAPSHOT_MISSING";
    const candMayBeNull = row.status === "SNAPSHOT_ONLY";
    if (!(snapMayBeNull && row.snapshotHash === null) && !HASH_RE.test(row.snapshotHash ?? ""))
      return bad(
        row,
        i,
        "has no sha256 `snapshotHash`. A row keyed on the name alone is a mute button, which is " +
          "the defect this gate is built to refuse.",
      );
    if (!(candMayBeNull && row.candidateHash === null) && !HASH_RE.test(row.candidateHash ?? ""))
      return bad(row, i, "has no sha256 `candidateHash`.");
    if (snapMayBeNull && row.snapshotHash !== null)
      return bad(row, i, "is SNAPSHOT_MISSING but pins a `snapshotHash`; there is no body to hash.");
    if (candMayBeNull && row.candidateHash !== null)
      return bad(row, i, "is SNAPSHOT_ONLY but pins a `candidateHash`; there is no body to hash.");

    const hunksMustBeNull = row.status !== "DRIFT";
    if (hunksMustBeNull) {
      if (row.hunks !== null) return bad(row, i, "must pin `hunks: null` — only DRIFT has a magnitude.");
    } else if (!Number.isInteger(row.hunks) || row.hunks < 0) {
      return bad(row, i, "has no integer `hunks` magnitude.");
    }

    if (!DATE_RE.test(row.capturedAt ?? ""))
      return bad(row, i, "has no `capturedAt` YYYY-MM-DD date — an undated ratchet cannot expire.");
    if (typeof row.clearedBy !== "string" || row.clearedBy.length === 0)
      return bad(row, i, "has no `clearedBy` naming what removes it.");
    if (typeof row.reason !== "string" || row.reason.length < MIN_REASON_LEN)
      return bad(
        row,
        i,
        `has no \`reason\` of at least ${MIN_REASON_LEN} characters stating why the row is ` +
          "legitimate rather than a bug.",
      );

    const key = `${row.function}#${row.nargs}`;
    if (seen.has(key)) return bad(row, i, `duplicates ${key}; two rows for one identity is ambiguous.`);
    seen.add(key);
  });
  return findings;
}

// ───────────────────────────────────────────────────────────────────────────
// The comparison
// ───────────────────────────────────────────────────────────────────────────

const identity = (r) => `${r.function ?? r.name}#${r.nargs}`;

/**
 * The carried-migrations set, read by the SAME reader the lane and compose's
 * currency gate use (`judgeCarriedMarker`), so one rule decides what binds the
 * list to the dump. `{ ok: true, set }`, or `{ ok: false, kinds, detail }` when
 * the binding is unavailable (absent, unbound, or malformed marker).
 */
export function carriedFromMarker({ markerText, baselineSha }) {
  const r = judgeCarriedMarker({
    markerText,
    baselineSha,
    markerLabel: MARKER_FILE,
    baselineLabel: SNAPSHOT_FILE,
  });
  if (r.defects.length === 0) return { ok: true, set: new Set(r.carried) };
  return {
    ok: false,
    kinds: [...new Set(r.defects.map((d) => d.kind))],
    detail: r.defects[0].detail,
  };
}

/** The migrations listing is unavailable: no source can be shown to exist. */
const MIGRATIONS_NOT_SUPPLIED = () => null;

const CARRIED_NOT_SUPPLIED = () => ({
  ok: false,
  kinds: ["marker-not-supplied"],
  detail: "no carried-migrations marker was supplied",
});

/** Names + hashes + magnitudes ONLY. Never a slice of a body. */
function describeRow(r) {
  return (
    `${r.status} ${r.name}/${r.nargs} ` +
    `snapshot=${r.snapshotHash ?? "(absent)"} chain=${r.candidateHash ?? "(absent)"}` +
    (r.hunks === undefined || r.hunks === null ? "" : ` differing-lines=${r.hunks}`)
  );
}

/**
 * Pure text in, verdict out — the injectable seam (PATTERNS shared pattern 3),
 * so every red arm here and in the vitest runs with no file, no lane and no
 * credential.
 */
export function checkContentDrift({
  snapshotSql,
  chainSql,
  allowlist = CONTENT_DRIFT_ALLOWLIST,
  chainIndex = new Map(),
  chainSources = new Map(),
  carried = CARRIED_NOT_SUPPLIED,
  migrations = MIGRATIONS_NOT_SUPPLIED,
}) {
  const findings = validateAllowlist(allowlist);
  const measureFails = [];
  const awaiting = [];
  // The marker is read at most once, and only when a row needs classifying.
  let carriedValue;
  let carriedLoaded = false;
  const loadCarried = () => {
    if (!carriedLoaded) {
      carriedValue = typeof carried === "function" ? carried() : carried;
      carriedLoaded = true;
    }
    return carriedValue;
  };

  // The migrations listing is read at most once too, and only for an uncarried source.
  let migrationsValue;
  let migrationsLoaded = false;
  const loadMigrations = () => {
    if (!migrationsLoaded) {
      migrationsValue = typeof migrations === "function" ? migrations() : migrations;
      migrationsLoaded = true;
    }
    return migrationsValue;
  };

  let rows;
  try {
    rows = diffFunctionBodies(snapshotSql, chainSql);
  } catch (err) {
    if (!err?.charsetRefusal) throw err;
    const r = err.charsetRefusal;
    // Identifier-and-position facts only — never the source line. Same contract
    // as sql-body-normalize.mjs's own reportCharsetRefusal.
    measureFails.push({
      reason:
        `sql-body-normalize refused an identifier at line ${r.line} (read '${r.prefix}' then hit ` +
        `'${r.offender}', ${r.codepoint}). NOTHING was compared, so this is a MEASURE_FAIL rather ` +
        "than a clean run.",
    });
    return summarize({ rows: [], findings, measureFails, allowlist, ok: false });
  }

  const counts = { MATCH: 0, DRIFT: 0, SNAPSHOT_MISSING: 0, SNAPSHOT_ONLY: 0, UNCOMPARABLE: 0 };
  for (const r of rows) counts[r.status] = (counts[r.status] ?? 0) + 1;

  const byIdentity = new Map(allowlist.map((row) => [identity(row), row]));
  const consumed = new Set();
  let markerFailReported = false;
  let migrationsFailReported = false;
  // WR-06: a ternary used to sit here returning SNAPSHOT_FILE from BOTH arms —
  // dead code shaped like a rule. Its apparent intent ("SNAPSHOT_ONLY names the
  // dump, because it has no chain counterpart") does not hold either:
  // `diffFunctionBodies` only emits SNAPSHOT_ONLY when a SAME-NAMED chain
  // definition exists, or when the chain side is empty — and in that second case
  // the lookup misses and the fallback already names the dump. So the chain file
  // is the file a human opens for every status, and lookup-then-fallback is the
  // whole rule. Self-test arm 7 pins the attribution against a re-flip.
  const fileFor = (r) => chainIndex.get(r.name) ?? SNAPSHOT_FILE;

  for (const r of rows) {
    if (r.status === "UNCOMPARABLE") {
      // D-02: never a pass. It carries no `file=` so a findings count can never
      // be inflated by a measurement failure.
      measureFails.push({
        reason:
          `${r.name}/${r.nargs}: no dollar-quoted body on the ${r.side} side, so the two bodies ` +
          "were NOT compared. UNCOMPARABLE is never allowlistable — an absent measurement is not a zero.",
      });
      continue;
    }
    if (r.status === "MATCH") continue;

    const pinned = byIdentity.get(identity(r));
    if (!pinned) {
      // AWAITING-REDUMP (Phase 279): only here, in the not-allowlisted branch, so an
      // allowlisted function can never reach the verdict. Only DRIFT and
      // SNAPSHOT_MISSING with a KNOWN source migration are candidates.
      const source = chainSources.get(`${r.name}/${r.nargs}`);
      if ((r.status === "DRIFT" || r.status === "SNAPSHOT_MISSING") && source !== undefined) {
        const c = loadCarried();
        if (c.ok) {
          if (!c.set.has(source)) {
            // Uncarried is only half of "not carried YET": the migration must also exist in
            // the tree. A header naming a missing or misspelled file keeps the row a finding.
            const onDisk = loadMigrations();
            if (onDisk?.has(source)) {
              awaiting.push({ name: r.name, nargs: r.nargs, status: r.status, source });
              continue;
            }
            if (!onDisk && !migrationsFailReported) {
              migrationsFailReported = true;
              measureFails.push({
                reason:
                  "the migrations directory could not be listed, so no source migration can be shown " +
                  "to exist. The rows that needed it stay findings.",
              });
            }
          }
        } else if (!markerFailReported) {
          markerFailReported = true;
          measureFails.push({
            reason:
              `the carried-migrations marker could not bind to ${SNAPSHOT_FILE} (${c.kinds.join(", ")}): ` +
              `${c.detail} The rows that needed it stay findings.`,
          });
        }
      }
      findings.push({
        kind: "content-drift",
        file: fileFor(r),
        line: 0,
        message:
          `${describeRow(r)} — the committed ${SNAPSHOT_FILE} disagrees with the migration chain ` +
          `for \`${r.name}\`, and no CONTENT_DRIFT_ALLOWLIST row pins this disagreement.`,
      });
      continue;
    }
    consumed.add(identity(r));
    const same =
      pinned.status === r.status &&
      (pinned.snapshotHash ?? null) === (r.snapshotHash ?? null) &&
      (pinned.candidateHash ?? null) === (r.candidateHash ?? null) &&
      (pinned.hunks ?? null) === (r.hunks ?? null);
    if (!same) {
      findings.push({
        kind: "allowlist-hash-moved",
        file: fileFor(r),
        line: 0,
        message:
          `\`${r.name}\` IS allowlisted, but this is a DIFFERENT disagreement from the pinned one. ` +
          `pinned: ${pinned.status} snapshot=${pinned.snapshotHash ?? "(absent)"} ` +
          `chain=${pinned.candidateHash ?? "(absent)"}` +
          (pinned.hunks === null ? "" : ` differing-lines=${pinned.hunks}`) +
          `; measured: ${describeRow(r)}. The allowlist pins a specific known drift, never a name — ` +
          "so a new drift on an already-pinned function still fails.",
      });
    }
  }

  for (const row of allowlist) {
    if (consumed.has(identity(row))) continue;
    findings.push({
      kind: "allowlist-stale",
      file: "scripts/baseline-content-drift-check.mjs",
      line: 0,
      message:
        `\`${row.function}\`/${row.nargs} is pinned as ${row.status} (captured ${row.capturedAt}) but ` +
        "the corpus reports no such disagreement — it now MATCHes, or the function is gone. " +
        "DELETE THIS ROW from CONTENT_DRIFT_ALLOWLIST. The list may only shrink; a row that has " +
        "stopped being true is a row that would silence a future real drift.",
    });
  }

  return summarize({
    rows,
    counts,
    findings,
    measureFails,
    allowlist,
    awaiting,
    ok: findings.length === 0 && measureFails.length === 0,
  });
}

function summarize({ rows, counts, findings, measureFails, allowlist, awaiting, ok }) {
  return {
    ok,
    findings,
    measureFails,
    awaiting: awaiting ?? [],
    rows: rows ?? [],
    counts: counts ?? { MATCH: 0, DRIFT: 0, SNAPSHOT_MISSING: 0, SNAPSHOT_ONLY: 0, UNCOMPARABLE: 0 },
    compared: (rows ?? []).length,
    allowlisted: allowlist.length,
    // IN-01: the NAMES travel with the COUNT, off the same list. `report()` used
    // to print the module-level constant beside a count derived from whatever
    // list actually ran, so an injected allowlist produced a count and a name
    // list describing two different things.
    allowlistNames: allowlist.map((r) => `${r.function}/${r.nargs}`),
  };
}

/** The real corpus. Both paths are hard failures when absent (D-02). */
export function checkRepo(opts = {}) {
  const snapPath = resolve(opts.snapshotFile ?? join(REPO_ROOT, SNAPSHOT_FILE));
  const chainDir = resolve(opts.chainDir ?? join(REPO_ROOT, CHAIN_DIR));
  const allowlist = opts.allowlist ?? CONTENT_DRIFT_ALLOWLIST;
  // The floor is an opt for the SAME reason snapshotFile/chainDir/allowlist are:
  // the self-test and the specs drive deliberately tiny synthetic corpora, which
  // are legitimately below the real corpus's pinned floor. The CLI never passes
  // it, so the shipped gate always uses COMPARED_FLOOR.
  const comparedFloor = opts.comparedFloor ?? COMPARED_FLOOR;

  if (!existsSync(snapPath))
    return {
      ...summarize({ findings: [], measureFails: [], allowlist, ok: false }),
      measureFails: [
        {
          reason: `${SNAPSHOT_FILE} does not exist. NOTHING was compared. An absent baseline is a hard failure, never a skip.`,
        },
      ],
      chainFiles: 0,
    };
  if (!existsSync(chainDir))
    return {
      ...summarize({ findings: [], measureFails: [], allowlist, ok: false }),
      measureFails: [
        { reason: `${CHAIN_DIR} does not exist. NOTHING was compared — regenerate it with \`npm run schema:functions\`.` },
      ],
      chainFiles: 0,
    };

  const chain = buildChainSql(chainDir);
  if (chain.files.length === 0)
    return {
      ...summarize({ findings: [], measureFails: [], allowlist, ok: false }),
      measureFails: [
        { reason: `${CHAIN_DIR} contains zero *.sql files. A corpus of zero compares nothing and must never read as clean.` },
      ],
      chainFiles: 0,
    };

  // Read the dump ONCE as bytes: the marker binds to the hash of exactly what was
  // compared, never to a sha the marker states about itself.
  const snapBytes = readFileSync(snapPath);
  const baselineSha = createHash("sha256").update(snapBytes).digest("hex");
  const markerFile = resolve(opts.markerFile ?? join(REPO_ROOT, MARKER_FILE));
  const migrationsDir = resolve(opts.migrationsDir ?? join(REPO_ROOT, MIGRATIONS_DIR));
  const result = checkContentDrift({
    snapshotSql: snapBytes.toString("utf8"),
    chainSql: chain.sql,
    allowlist,
    chainIndex: chain.index,
    chainSources: chain.sources,
    carried: () => {
      let markerText = null;
      try {
        markerText = readFileSync(markerFile, "utf8");
      } catch {
        markerText = null;
      }
      return carriedFromMarker({ markerText, baselineSha });
    },
    migrations: () => {
      try {
        return new Set(readdirSync(migrationsDir).filter((f) => f.endsWith(".sql")));
      } catch {
        return null;
      }
    },
  });
  // [CR-01] The FLOOR. The three guards above prove the two paths EXIST and that
  // the chain directory is non-empty; none of them proves a single function was
  // actually compared. Both sides run through ONE parser (`diffFunctionBodies` ->
  // `extractFunctionDefs`), which is the SP-C05 shape `prod-body-drift-check.sh`
  // names and defends against with a zero-name refusal: a definition the parser
  // stops recognising vanishes from BOTH sides at once, so they agree by
  // construction and the run reads clean. Measured 2026-09-08 on a 120-file chain
  // the parser recognised nothing in: `compared 0, findings 0, ok true, EXIT 0`.
  // That was masked ONLY by the three allowlist rows' staleness findings, and this
  // file's own header says that list may only shrink to zero — so the mask is
  // scheduled to be removed. A corpus of zero compares nothing and must never read
  // as clean, exactly as the zero-chain-files guard above already says.
  if (result.compared > 0 && result.compared < comparedFloor)
    return {
      ...result,
      ok: false,
      measureFails: [
        ...result.measureFails,
        {
          reason:
            `only ${result.compared} function(s) were compared, below the pinned COMPARED_FLOOR of ` +
            `${comparedFloor}. A function has left the corpus on BOTH sides at once — either a real ` +
            "removal (update COMPARED_FLOOR in the same commit and say why) or the shared parser " +
            "blinding itself, which is the SP-C05 defect this gate exists to catch.",
        },
      ],
      chainFiles: chain.files.length,
    };
  if (result.compared === 0)
    return {
      ...result,
      ok: false,
      measureFails: [
        ...result.measureFails,
        {
          reason:
            `${SNAPSHOT_FILE} and ${CHAIN_DIR} both parsed, but ZERO functions were compared ` +
            `(chain files ${chain.files.length}). NOTHING was measured, so this is a MEASURE_FAIL ` +
            "rather than a clean run — the single shared parser recognising nothing makes both " +
            "sides agree vacuously.",
        },
      ],
      chainFiles: chain.files.length,
    };
  return { ...result, chainFiles: chain.files.length };
}

// ───────────────────────────────────────────────────────────────────────────
// Reporting
// ───────────────────────────────────────────────────────────────────────────

/** The scope boundary, PRINTED on every run — green as well as red. */
export const SCOPE_SENTENCE =
  "SCOPE — this gate compares FUNCTION BODIES ONLY (normalized: comments stripped, whitespace " +
  "collapsed). It does NOT compare tables, columns, policies, triggers, grants, indexes, defaults " +
  "or extensions. The chain side is supabase/schema/functions/*.sql, a HERMETIC TEXT-REPLAY " +
  "rendering of supabase/migrations/** (currency gated by `tsx scripts/dump-sql-functions.ts " +
  "--check`), NOT a live replay: 69 of 262 migrations fail to replay from empty, so a live replay " +
  "is impossible here, not merely slow.";

export function report(result) {
  for (const mf of result.measureFails) {
    console.error(`::error::MEASURE_FAIL — ${mf.reason}`);
  }
  for (const f of result.findings) {
    console.error(`::error file=${f.file},line=${f.line}::${f.kind} — ${f.message}`);
  }
  // The summary ALWAYS prints, at zero as well, so "clean" and "did not run"
  // never look the same in a CI log.
  console.log(`baseline-content-drift: chain files ${result.chainFiles ?? 0} (${CHAIN_DIR}/*.sql, sorted)`);
  console.log(
    `baseline-content-drift: functions compared ${result.compared} — ` +
      `MATCH ${result.counts.MATCH}, DRIFT ${result.counts.DRIFT}, ` +
      `SNAPSHOT_MISSING ${result.counts.SNAPSHOT_MISSING}, SNAPSHOT_ONLY ${result.counts.SNAPSHOT_ONLY}, ` +
      `UNCOMPARABLE ${result.counts.UNCOMPARABLE}`,
  );
  console.log(
    `baseline-content-drift: allowlisted rows ${result.allowlisted} — ` +
      (result.allowlisted ? (result.allowlistNames ?? []).join(", ") : "(none)"),
  );
  console.log(`baseline-content-drift: findings ${result.findings.length}`);
  // Awaiting rows are a DISPOSITION of some DRIFT / SNAPSHOT_MISSING rows, not a
  // finding: plain stdout, never `::`-prefixed, never stderr. Names, counts,
  // statuses and basenames only.
  const awaiting = result.awaiting ?? [];
  console.log(`baseline-content-drift: awaiting-redump ${awaiting.length}`);
  for (const a of awaiting) {
    console.log(
      `baseline-content-drift: awaiting ${a.name}/${a.nargs} — ${a.status}, ` +
        `source migration ${a.source} is not carried by the dump yet`,
    );
  }
  console.log(`baseline-content-drift: ${SCOPE_SENTENCE}`);
  if (!result.ok) {
    console.error(
      "::error::baseline-content-drift FAILED. Each line above is a function whose committed " +
        `${SNAPSHOT_FILE} body disagrees with the migration chain, or an allowlist row that has ` +
        "stopped describing the disagreement it pinned. ⛔ This is NEVER cleared by adding a row: " +
        "the list may only shrink. What clears a row is a regeneration of the baseline from PROD " +
        "as a separate reviewed act, which also moves the sha256 in supabase/schema/BASELINE.md.",
    );
  }
  return result.ok ? 0 : 1;
}

// ───────────────────────────────────────────────────────────────────────────
// Self-test — synthetic corpora, one arm per documented behaviour
// ───────────────────────────────────────────────────────────────────────────

/** A minimal but REAL dollar-quoted function definition. */
function fn(name, body, args = "") {
  return `CREATE OR REPLACE FUNCTION public.${name}(${args})\nRETURNS void\nLANGUAGE plpgsql\nAS $$\nBEGIN\n${body}\nEND;\n$$;\n`;
}

const ROW_TEMPLATE = {
  capturedAt: "2026-09-07",
  clearedBy: "A self-test fixture; removed when the fixture is.",
  reason:
    "Self-test fixture row. It exists to drive one arm of the gate's own proof and never describes " +
    "a real disagreement in this repository's corpus.",
};

/** Measure one identity's hashes off a real diff so no hash is hand-typed. */
function measure(snapshotSql, chainSql, name) {
  return diffFunctionBodies(snapshotSql, chainSql).find((r) => r.name === name);
}

export function selfTest() {
  const checks = [];
  const assert = (cond, msg) => checks.push({ cond: Boolean(cond), msg });
  const run = (snapshotSql, chainSql, allowlist) =>
    checkContentDrift({ snapshotSql, chainSql, allowlist });
  const kinds = (res) => res.findings.map((f) => f.kind);

  // ── The GREEN arm. Red arms alone cannot show a clean pass. ──────────────
  {
    const same = fn("alpha", "  PERFORM 1;");
    const res = run(same, same, []);
    assert(res.ok, "GREEN: identical corpora with an empty allowlist must pass");
    assert(res.findings.length === 0, "GREEN: identical corpora produce zero findings");
    assert(res.counts.MATCH === 1, "GREEN: identical corpora report exactly one MATCH");
    assert(res.measureFails.length === 0, "GREEN: identical corpora produce zero MEASURE_FAILs");
  }

  // ── 1. DRIFT, not allowlisted -> one finding NAMING the function. ────────
  const snapA = fn("alpha", "  PERFORM 1;");
  const chainA = fn("alpha", "  PERFORM 2;");
  {
    const res = run(snapA, chainA, []);
    assert(!res.ok, "DRIFT: an unallowlisted drifting body must FAIL");
    assert(kinds(res).join() === "content-drift", "DRIFT: fires exactly `content-drift`");
    assert(res.findings[0].message.includes("alpha"), "DRIFT: the finding NAMES the function");
    assert(res.counts.DRIFT === 1, "DRIFT: the census counts one DRIFT row");
  }

  // ── 2. DRIFT allowlisted at the EXACT pinned pair -> no finding. ─────────
  const mA = measure(snapA, chainA, "alpha");
  const pinA = {
    ...ROW_TEMPLATE,
    function: "alpha",
    nargs: mA.nargs,
    status: "DRIFT",
    snapshotHash: mA.snapshotHash,
    candidateHash: mA.candidateHash,
    hunks: mA.hunks,
  };
  {
    const res = run(snapA, chainA, [pinA]);
    assert(res.ok, "PINNED: an exactly-pinned drift passes");
    assert(res.findings.length === 0, "PINNED: an exactly-pinned drift produces zero findings");
  }

  // ── 3. The hashes MOVED -> still fails. The pin is not a name. ───────────
  {
    const chainA2 = fn("alpha", "  PERFORM 3;");
    const res = run(snapA, chainA2, [pinA]);
    assert(!res.ok, "HASH-MOVED: a DIFFERENT drift on an allowlisted function must still FAIL");
    assert(kinds(res).join() === "allowlist-hash-moved", "HASH-MOVED: fires `allowlist-hash-moved`");
    assert(
      res.findings[0].message.includes(pinA.candidateHash) &&
        res.findings[0].message.includes(measure(snapA, chainA2, "alpha").candidateHash),
      "HASH-MOVED: the finding quotes BOTH the pinned and the measured hash",
    );
  }

  // ── 4. An allowlisted row that is now MATCH -> STALE, "delete this row". ─
  {
    const res = run(snapA, snapA, [pinA]);
    assert(!res.ok, "STALE: a row that no longer describes a disagreement must FAIL");
    assert(kinds(res).join() === "allowlist-stale", "STALE: fires `allowlist-stale`");
    assert(
      /DELETE THIS ROW/i.test(res.findings[0].message),
      "STALE: the finding tells the operator to DELETE the row",
    );
  }

  // ── 5. UNCOMPARABLE -> MEASURE_FAIL, never a pass, and no `file=`. ───────
  {
    // `LANGUAGE sql ... AS 'body'` has no dollar-quoted body by construction.
    const uncomparable = "CREATE OR REPLACE FUNCTION public.beta() RETURNS int LANGUAGE sql AS 'SELECT 1';\n";
    const res = run(snapA, uncomparable, []);
    assert(!res.ok, "UNCOMPARABLE: must never be a pass");
    assert(res.measureFails.length === 1, "UNCOMPARABLE: reported as exactly one MEASURE_FAIL");
    assert(res.findings.length === 0, "UNCOMPARABLE: is NOT counted as a `file=` finding");
    assert(
      res.measureFails[0].reason.includes("never allowlistable"),
      "UNCOMPARABLE: says out loud that it cannot be allowlisted",
    );
  }

  // ── 6. SNAPSHOT_MISSING -> a finding, allowlistable with a null snapshot. ─
  {
    const res = run("", chainA, []);
    assert(!res.ok, "SNAPSHOT_MISSING: a chain function absent from the baseline must FAIL");
    assert(res.counts.SNAPSHOT_MISSING === 1, "SNAPSHOT_MISSING: counted in the census");
    assert(kinds(res).join() === "content-drift", "SNAPSHOT_MISSING: fires `content-drift`");
    const m = measure("", chainA, "alpha");
    const pin = {
      ...ROW_TEMPLATE,
      function: "alpha",
      nargs: m.nargs,
      status: "SNAPSHOT_MISSING",
      snapshotHash: null,
      candidateHash: m.candidateHash,
      hunks: null,
    };
    const res2 = run("", chainA, [pin]);
    assert(res2.ok, "SNAPSHOT_MISSING: pinnable with `snapshotHash: null` (structural, not omitted)");
  }

  // ── 7. SNAPSHOT_ONLY is a FINDING, not a silently-advisory status. ───────
  {
    // Two same-named committed overloads, one chain body: the unmatched
    // committed body reports SNAPSHOT_ONLY.
    const snap = fn("alpha", "  PERFORM 1;") + fn("alpha", "  PERFORM 9;", "p int");
    const res = run(snap, fn("alpha", "  PERFORM 1;"), []);
    assert(res.counts.SNAPSHOT_ONLY === 1, "SNAPSHOT_ONLY: the fixture actually produces the status");
    assert(!res.ok, "SNAPSHOT_ONLY: is a FINDING, not silently ignored");
    assert(kinds(res).includes("content-drift"), "SNAPSHOT_ONLY: fires `content-drift`");
    // WR-06: with no chainIndex the annotation falls back to the dump...
    assert(
      res.findings[0].file === SNAPSHOT_FILE,
      "SNAPSHOT_ONLY: with no chain index, the finding names the committed dump",
    );
    // ...and with one, it names the chain file that DOES define this name. The
    // pair is what makes the attribution rule falsifiable: assert only the first
    // and a lookup that stopped working would still read as correct.
    const idx = new Map([["alpha", `${CHAIN_DIR}/alpha.sql`]]);
    const resIdx = checkContentDrift({
      snapshotSql: snap,
      chainSql: fn("alpha", "  PERFORM 1;"),
      allowlist: [],
      chainIndex: idx,
    });
    assert(
      resIdx.findings[0].file === `${CHAIN_DIR}/alpha.sql`,
      "SNAPSHOT_ONLY: a same-named chain definition exists, so the finding names the chain file",
    );
  }

  // ── 8. A name-only allowlist row is REFUSED at startup. ──────────────────
  {
    const res = run(snapA, snapA, [{ function: "alpha" }]);
    assert(!res.ok, "MALFORMED: a name-only row must be refused");
    assert(
      kinds(res).includes("allowlist-malformed"),
      "MALFORMED: a name-only row fires `allowlist-malformed`",
    );
    const res2 = run(snapA, chainA, [{ ...pinA, snapshotHash: undefined }]);
    assert(
      kinds(res2).includes("allowlist-malformed"),
      "MALFORMED: a row missing `snapshotHash` fires `allowlist-malformed`",
    );
    const res3 = run(snapA, chainA, [{ ...pinA, capturedAt: "recently" }]);
    assert(
      kinds(res3).includes("allowlist-malformed"),
      "MALFORMED: a row with a non-ISO `capturedAt` fires `allowlist-malformed`",
    );
    const res4 = run(snapA, chainA, [{ ...pinA, reason: "known" }]);
    assert(
      kinds(res4).includes("allowlist-malformed"),
      "MALFORMED: a row with a one-word `reason` fires `allowlist-malformed`",
    );
    const res5 = run(snapA, chainA, [{ ...pinA, status: "MATCH" }]);
    assert(
      kinds(res5).includes("allowlist-malformed"),
      "MALFORMED: MATCH is not an allowlistable status",
    );
    // Validation runs BEFORE the comparison, so it bites on a CLEAN corpus too.
    assert(
      !run(snapA, snapA, [{ function: "alpha" }]).ok,
      "MALFORMED: a bad row fails even when the corpus itself is clean",
    );
  }

  // ── 9. The output contract: names/hashes/counts, never body text. ────────
  {
    const res = run(snapA, chainA, []);
    const emitted = [
      ...res.findings.map((f) => `${f.file} ${f.kind} ${f.message}`),
      ...res.measureFails.map((m) => m.reason),
    ].join("\n");
    assert(!emitted.includes("PERFORM"), "OUTPUT: no statement text from either body appears");
    assert(!/BEGIN|END;|\$\$/.test(emitted), "OUTPUT: no dollar-quote or block delimiters appear");
    assert(emitted.includes(measure(snapA, chainA, "alpha").candidateHash), "OUTPUT: hashes ARE reported");
  }

  // ── 10. The real allowlist itself must be well-formed. ──────────────────
  {
    const bad = validateAllowlist(CONTENT_DRIFT_ALLOWLIST);
    assert(bad.length === 0, `REAL ALLOWLIST: every shipped row validates (${bad[0]?.message ?? ""})`);
    assert(
      CONTENT_DRIFT_ALLOWLIST.every((r) => r.snapshotHash !== undefined && r.candidateHash !== undefined),
      "REAL ALLOWLIST: every row carries BOTH hash fields explicitly",
    );
  }

  // Run `report()` with console swapped out, restoring both in a `finally`.
  const capture = (result) => {
    const lines = [];
    const origLog = console.log;
    const origErr = console.error;
    console.log = (...a) => lines.push(a.join(" "));
    console.error = (...a) => lines.push(a.join(" "));
    let code;
    try {
      code = report(result);
    } finally {
      console.log = origLog;
      console.error = origErr;
    }
    return { code, lines: lines.flatMap((l) => l.split("\n")) };
  };

  // ── E2E-FILES (tracer, Phase 279 LEFT-03). The whole path off DISK: a chain file
  // whose source migration the dump does not carry, a marker bound to the dump's
  // own bytes, and `report()` printing the verdict by name. ────────────────────
  {
    const sha256Hex = (buf) => createHash("sha256").update(buf).digest("hex");
    const SRC_NEW = "20260102000000_alpha_redefined.sql";
    const SRC_OLD = "20260101000000_alpha_created.sql";
    const dumpText = fn("alpha", "  PERFORM 1;");
    const dir = mkdtempSync(join(tmpdir(), "baseline-drift-e2e-"));
    try {
      const snapshotFile = join(dir, "baseline.sql");
      const chainDir = join(dir, "functions");
      mkdirSync(chainDir);
      const migrationsDir = join(dir, "migrations");
      mkdirSync(migrationsDir);
      for (const m of [SRC_OLD, SRC_NEW]) writeFileSync(join(migrationsDir, m), "-- synthetic\n");
      writeFileSync(snapshotFile, dumpText);
      writeFileSync(
        join(chainDir, "alpha.sql"),
        `-- source migration: ${SRC_NEW}\n${fn("alpha", "  PERFORM 2;")}`,
      );
      const writeMarker = (name, shaHex, entries) => {
        const f = join(dir, name);
        writeFileSync(f, `# self-test marker\nbaseline-sha256: ${shaHex}\n${entries.join("\n")}\n`);
        return f;
      };
      const dumpSha = sha256Hex(Buffer.from(dumpText, "utf8"));
      const go = (markerFile) =>
        checkRepo({ snapshotFile, chainDir, markerFile, migrationsDir, allowlist: [], comparedFloor: 0 });

      // (1)(2)(3) uncarried source, marker bound to the dump's bytes -> awaiting, green.
      const markerOk = writeMarker("marker-ok.txt", dumpSha, [SRC_OLD]);
      const res = go(markerOk);
      const aw = res.awaiting ?? [];
      assert(
        res.ok && res.findings.length === 0 && res.measureFails.length === 0,
        "E2E-FILES: an uncarried redefinition with a sha-bound marker is green, with no finding and no MEASURE_FAIL",
      );
      assert(
        aw.length === 1 &&
          aw[0].name === "alpha" &&
          aw[0].nargs === 0 &&
          aw[0].status === "DRIFT" &&
          aw[0].source === SRC_NEW,
        "E2E-FILES: exactly one awaiting row, naming alpha/0, DRIFT and the uncarried source migration",
      );
      const out = capture(res);
      assert(
        out.code === 0 &&
          out.lines.filter((l) => l === "baseline-content-drift: awaiting-redump 1").length === 1 &&
          out.lines.filter((l) => l.startsWith("baseline-content-drift: awaiting alpha/0 ") && l.includes(SRC_NEW))
            .length === 1 &&
          out.lines.includes("baseline-content-drift: findings 0") &&
          !out.lines.some((l) => l.startsWith("::")),
        "E2E-FILES: report() exits 0 and prints the awaiting-redump 1 line, the per-function line and findings 0, with no `::` line",
      );

      // (4) the same corpus with the source migration CARRIED is real drift.
      const markerCarried = writeMarker("marker-carried.txt", dumpSha, [SRC_OLD, SRC_NEW]);
      const resC = go(markerCarried);
      const outC = capture(resC);
      assert(
        !resC.ok &&
          kinds(resC).join() === "content-drift" &&
          (resC.awaiting ?? []).length === 0 &&
          outC.code === 1 &&
          outC.lines.includes("baseline-content-drift: awaiting-redump 0"),
        "E2E-FILES: with the source migration carried the same drift is one content-drift finding and awaiting-redump is 0",
      );

      // (5) a marker bound to a DIFFERENT dump's bytes: checkRepo must bind to the
      // bytes it READ, so this is one MEASURE_FAIL and the row stays a finding.
      const otherDump = sha256Hex(Buffer.from(fn("alpha", "  PERFORM 2;"), "utf8"));
      const resM = go(writeMarker("marker-other.txt", otherDump, [SRC_OLD]));
      assert(
        !resM.ok &&
          resM.measureFails.length === 1 &&
          resM.measureFails[0].reason.includes("marker-sha-mismatch") &&
          kinds(resM).join() === "content-drift" &&
          (resM.awaiting ?? []).length === 0 &&
          capture(resM).code === 1,
        "E2E-FILES: a marker bound to another dump's bytes is one marker-sha-mismatch MEASURE_FAIL and the row stays a finding",
      );

      // (6) WR-03: a header naming a migration that is not in the migrations directory
      // (a typo) is not "uncarried": the row stays a finding.
      writeFileSync(
        join(chainDir, "alpha.sql"),
        `-- source migration: 20260102000000_alpha_redefind.sql\n${fn("alpha", "  PERFORM 2;")}`,
      );
      const resT = go(markerOk);
      assert(
        !resT.ok &&
          kinds(resT).join() === "content-drift" &&
          (resT.awaiting ?? []).length === 0 &&
          resT.measureFails.length === 0 &&
          capture(resT).code === 1,
        "E2E-FILES: a header naming a migration that does not exist on disk stays one content-drift finding, never awaiting",
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  // ── AWAITING-REDUMP arms A-L (Phase 279 LEFT-03). In-memory through
  // `checkContentDrift`; every `carried` value comes from the REAL
  // `carriedFromMarker`, so each arm runs the shared reader. ─────────────────────
  {
    const SHA = "ab".repeat(32);
    const SHA_OFF_BY_ONE = SHA.slice(0, -1) + (SHA.endsWith("b") ? "a" : "b");
    const SRC_C = "20260101000000_alpha_created.sql"; // listed by the marker: carried
    const SRC_U = "20260102000000_alpha_redefined.sql"; // not listed: uncarried
    const SRC_X = "20260103000000_alpha_again.sql"; // not listed: uncarried
    const markerText = (sha, entries) => `# synthetic\nbaseline-sha256: ${sha}\n${entries.join("\n")}\n`;
    const carriedOk = carriedFromMarker({ markerText: markerText(SHA, [SRC_C]), baselineSha: SHA });
    const srcMap = (entries) => new Map(entries);
    const go = (snapshotSql, chainSql, over = {}) =>
      checkContentDrift({
        snapshotSql,
        chainSql,
        allowlist: [],
        chainSources: srcMap([["alpha/0", SRC_U]]),
        carried: carriedOk,
        migrations: new Set([SRC_C, SRC_U, SRC_X]),
        ...over,
      });

    // A: an uncarried SNAPSHOT_MISSING is awaiting, not a finding.
    {
      const res = go("", chainA);
      assert(
        res.ok && res.findings.length === 0 && res.measureFails.length === 0,
        "AWAITING-A: an uncarried SNAPSHOT_MISSING is green, with no finding and no MEASURE_FAIL",
      );
      const aw = res.awaiting ?? [];
      assert(
        aw.length === 1 && aw[0].status === "SNAPSHOT_MISSING" && aw[0].source === SRC_U,
        "AWAITING-A: the row is awaiting, with its status and its uncarried source",
      );
    }
    // B: an uncarried DRIFT is awaiting.
    {
      const res = go(snapA, chainA);
      assert(res.ok && (res.awaiting ?? []).length === 1, "AWAITING-B: an uncarried DRIFT is green and awaiting");
    }
    // C: a carried DRIFT is real drift.
    {
      const res = go(snapA, chainA, { chainSources: srcMap([["alpha/0", SRC_C]]) });
      assert(
        !res.ok && kinds(res).join() === "content-drift" && (res.awaiting ?? []).length === 0,
        "AWAITING-C: a DRIFT whose source migration the marker LISTS is one content-drift finding, not awaiting",
      );
    }
    // D: a carried and an uncarried DRIFT in one run stay separate.
    {
      const snap = fn("alpha", "  PERFORM 1;") + fn("beta", "  PERFORM 1;");
      const chain = fn("alpha", "  PERFORM 2;") + fn("beta", "  PERFORM 2;");
      const res = go(snap, chain, {
        chainSources: srcMap([
          ["alpha/0", SRC_C],
          ["beta/0", SRC_U],
        ]),
      });
      assert(
        !res.ok &&
          res.findings.length === 1 &&
          res.findings[0].message.includes("alpha") &&
          !res.findings[0].message.includes("beta"),
        "AWAITING-D: beside an uncarried one, the carried DRIFT is the only finding",
      );
      assert(
        (res.awaiting ?? []).map((a) => a.name).join() === "beta",
        "AWAITING-D: and the uncarried one is the only awaiting row",
      );
    }
    // E: an allowlisted function never reaches the verdict.
    {
      const res = go(snapA, fn("alpha", "  PERFORM 3;"), { allowlist: [pinA] });
      assert(
        kinds(res).join() === "allowlist-hash-moved" && (res.awaiting ?? []).length === 0,
        "AWAITING-E: an uncarried redefinition of an ALLOWLISTED function stays allowlist-hash-moved",
      );
    }
    // F: the binding compares the full sha; one hex character off is a mismatch.
    {
      const off = carriedFromMarker({ markerText: markerText(SHA_OFF_BY_ONE, [SRC_C]), baselineSha: SHA });
      const res = go(snapA, chainA, { carried: off });
      assert(
        !res.ok && res.measureFails.length === 1 && res.measureFails[0].reason.includes("marker-sha-mismatch"),
        "AWAITING-F: a marker bound to a sha one hex character off is one marker-sha-mismatch MEASURE_FAIL",
      );
      assert(
        kinds(res).join() === "content-drift" && (res.awaiting ?? []).length === 0,
        "AWAITING-F: and the row stays a content-drift finding",
      );
    }
    // G: an absent marker is never read as an empty carried set.
    {
      const absent = carriedFromMarker({ markerText: null, baselineSha: SHA });
      const res = go(snapA, chainA, { carried: absent });
      assert(
        !res.ok &&
          res.measureFails.length === 1 &&
          res.measureFails[0].reason.includes("marker-unreadable") &&
          kinds(res).join() === "content-drift",
        "AWAITING-G: an absent marker is one marker-unreadable MEASURE_FAIL and the row stays a finding",
      );
    }
    // H: the marker is read lazily, and only when a row needs it.
    {
      let calls = 0;
      const counting = () => {
        calls += 1;
        return { ok: false, kinds: ["marker-unreadable"], detail: "x" };
      };
      const same = fn("alpha", "  PERFORM 1;");
      const identical = go(same, same, { carried: counting });
      go(snapA, chainA, { carried: counting, chainSources: new Map() });
      assert(
        calls === 0 && identical.ok && identical.measureFails.length === 0,
        "AWAITING-H: identical corpora and a headerless DRIFT never evaluate the marker",
      );
    }
    // I: a function with no known source migration has no verdict.
    {
      const res = go(snapA, chainA, { chainSources: new Map() });
      assert(
        kinds(res).join() === "content-drift" && (res.awaiting ?? []).length === 0,
        "AWAITING-I: a DRIFT on a function whose chain file has no source header stays a finding",
      );
    }
    // J: SNAPSHOT_ONLY never reaches the verdict, even with an uncarried source.
    {
      const snap = fn("alpha", "  PERFORM 1;") + fn("alpha", "  PERFORM 9;", "p int");
      const res = go(snap, fn("alpha", "  PERFORM 1;"), { chainSources: srcMap([["alpha/1", SRC_U]]) });
      assert(
        res.counts.SNAPSHOT_ONLY === 1 && kinds(res).join() === "content-drift" && (res.awaiting ?? []).length === 0,
        "AWAITING-J: a SNAPSHOT_ONLY row with an uncarried source stays a content-drift finding",
      );
    }
    // K: two overloads in one chain file are keyed by name/nargs, each from its own header.
    {
      const dir = mkdtempSync(join(tmpdir(), "baseline-drift-sources-"));
      try {
        writeFileSync(
          join(dir, "alpha.sql"),
          `-- source migration: 20260101000000_alpha_zero.sql\n${fn("alpha", "  PERFORM 1;")}\n` +
            `-- source migration: 20260102000000_alpha_one.sql\n${fn("alpha", "  PERFORM 2;", "p int")}`,
        );
        writeFileSync(join(dir, "beta.sql"), fn("beta", "  PERFORM 3;"));
        const { sources } = buildChainSql(dir);
        assert(
          sources.get("alpha/0") === "20260101000000_alpha_zero.sql" &&
            sources.get("alpha/1") === "20260102000000_alpha_one.sql" &&
            !sources.has("beta/0"),
          "AWAITING-K: two overloads in one chain file take each its own header, and a headerless file has no source",
        );
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }
    // L: output contract — names, counts and basenames, never body text.
    {
      const uncomparable = "CREATE OR REPLACE FUNCTION public.beta() RETURNS int LANGUAGE sql AS 'SELECT 1';\n";
      const res = go(snapA, chainA + uncomparable);
      const text = capture(res).lines.join("\n");
      assert(
        (res.awaiting ?? []).length === 1 &&
          res.measureFails.length === 1 &&
          !text.includes("PERFORM") &&
          !text.includes("$$") &&
          text.includes("alpha") &&
          text.includes(SRC_U),
        "AWAITING-L: a report holding an awaiting row and a MEASURE_FAIL names the row and carries no body text",
      );
    }
    // WR-01: a charset refusal inside a HEADERED chain segment is the named MEASURE_FAIL, not a throw.
    {
      const dir = mkdtempSync(join(tmpdir(), "baseline-drift-charset-"));
      try {
        const snapshotFile = join(dir, "baseline.sql");
        const chainDir = join(dir, "functions");
        mkdirSync(chainDir);
        writeFileSync(snapshotFile, fn("alpha", "  PERFORM 1;"));
        writeFileSync(
          join(chainDir, "alpha.sql"),
          `-- source migration: ${SRC_U}\n${fn("f\u00fa", "  PERFORM 2;")}`,
        );
        let res = null;
        let threw = null;
        try {
          res = checkRepo({ snapshotFile, chainDir, allowlist: [], comparedFloor: 0 });
        } catch (err) {
          threw = err;
        }
        assert(
          threw === null &&
            res !== null &&
            !res.ok &&
            res.measureFails.some((m) => m.reason.includes("sql-body-normalize refused an identifier")) &&
            capture(res).code === 1,
          "WR-01: a headered chain file with a non-ASCII identifier is the named charset-refusal MEASURE_FAIL and report() exits 1, never an uncaught throw",
        );
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }
    // WR-02a: a function two chain files attribute to different sources has no source: it stays a finding.
    {
      const dir = mkdtempSync(join(tmpdir(), "baseline-drift-ambiguous-"));
      try {
        writeFileSync(join(dir, "a.sql"), `-- source migration: ${SRC_U}\n${fn("alpha", "  PERFORM 2;")}`);
        writeFileSync(
          join(dir, "b.sql"),
          `-- source migration: ${SRC_X}\n${fn("alpha", "  PERFORM 2;")}`,
        );
        const { sql, sources } = buildChainSql(dir);
        const res = go(snapA, sql, { chainSources: sources });
        assert(
          !sources.has("alpha/0") && !res.ok && kinds(res).includes("content-drift") && (res.awaiting ?? []).length === 0,
          "WR-02: a function two chain files attribute to different sources gets no source, and its DRIFT stays a content-drift finding",
        );
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }
    // WR-02b: a header segment holding more than one definition gives none of them a source.
    {
      const dir = mkdtempSync(join(tmpdir(), "baseline-drift-twodefs-"));
      try {
        writeFileSync(
          join(dir, "a.sql"),
          `-- source migration: ${SRC_U}\n${fn("alpha", "  PERFORM 2;")}${fn("beta", "  PERFORM 2;")}`,
        );
        const { sql, sources } = buildChainSql(dir);
        const res = go(snapA, sql, { chainSources: sources });
        assert(
          !sources.has("alpha/0") &&
            !sources.has("beta/0") &&
            !res.ok &&
            kinds(res).includes("content-drift") &&
            (res.awaiting ?? []).length === 0,
          "WR-02: a header segment with two definitions gives neither a source, and the DRIFT stays a content-drift finding",
        );
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }
    // WR-03: an uncarried source counts as awaiting only when that migration exists in the tree.
    {
      const res = go(snapA, chainA, { migrations: new Set([SRC_C]) });
      assert(
        !res.ok &&
          kinds(res).join() === "content-drift" &&
          (res.awaiting ?? []).length === 0 &&
          res.measureFails.length === 0,
        "WR-03: an uncarried source absent from the migrations listing stays a content-drift finding, never awaiting",
      );
      const none = go(snapA, chainA, { migrations: () => null });
      assert(
        !none.ok &&
          none.measureFails.length === 1 &&
          none.measureFails[0].reason.includes("migrations directory") &&
          kinds(none).join() === "content-drift" &&
          (none.awaiting ?? []).length === 0,
        "WR-03: an unreadable migrations listing is one MEASURE_FAIL and the row stays a finding",
      );
    }
  }

  const failed = checks.filter((c) => !c.cond);
  for (const c of failed) console.error(`SELF-TEST FAIL: ${c.msg}`);
  if (checks.length !== EXPECTED_ASSERTIONS) {
    console.error(
      `=== SELF-TEST FAILED: ${checks.length} assertion(s) ran, but this self-test declares ` +
        `${EXPECTED_ASSERTIONS}. An arm was deleted, skipped, or added without updating ` +
        "EXPECTED_ASSERTIONS. A shrinking self-test that still says PASSED is the defect. ===",
    );
    return 1;
  }
  if (failed.length === 0) {
    console.log(
      `baseline-content-drift self-test OK: ${checks.length} assertions (declared ${EXPECTED_ASSERTIONS}) across ` +
        `${FINDING_KINDS.length} finding kinds (content-drift, allowlist-hash-moved, ` +
        "allowlist-stale, allowlist-malformed), plus UNCOMPARABLE->MEASURE_FAIL, the " +
        "awaiting-redump verdict, the no-body-text output contract, and one all-green arm.",
    );
  }
  return failed.length === 0 ? 0 : 1;
}

// ───────────────────────────────────────────────────────────────────────────
// CLI
// ───────────────────────────────────────────────────────────────────────────

export function main(argv) {
  if (argv[0] === "--self-test") return selfTest();
  if (argv.length > 0) {
    console.error(
      `baseline-content-drift: unknown argument "${argv[0]}". See the header of this file for usage.`,
    );
    return 2;
  }
  return report(checkRepo());
}

/**
 * Realpath-safe main-module guard — the `[VAC04-C2]` lesson: comparing
 * `import.meta.url` to `file://${process.argv[1]}` no-ops on symlinked or
 * space-bearing paths, silently turning the CLI into a library that exits 0
 * having measured nothing. Same idiom as `scripts/lint-app-guc.mjs`.
 */
function invokedDirectly() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return resolve(process.argv[1]) === fileURLToPath(import.meta.url);
  }
}

if (invokedDirectly()) {
  process.exit(main(process.argv.slice(2)));
}
