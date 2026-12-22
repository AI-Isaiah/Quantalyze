/**
 * SEC-005 regression test — enforces the API_KEY_USER_COLUMNS allowlist.
 *
 * Migration 027 revokes SELECT on api_keys encrypted columns
 * (api_key_encrypted, api_secret_encrypted, passphrase_encrypted,
 * dek_encrypted, nonce) from anon and authenticated roles. Any query that
 * projects `*` from `api_keys` via a user-scoped client will silently
 * return NULL for those columns, because PostgREST returns NULL for
 * columns the caller lacks SELECT on — not an error.
 *
 * This test scans the user-scoped Supabase call sites in src/** and fails
 * if any of them uses `.from("api_keys").select("*")`. Breaking the rule
 * would reintroduce the silent-NULL UI bug the migration is designed to
 * surface loudly.
 *
 * Allowed patterns:
 *   .from("api_keys").select(API_KEY_USER_COLUMNS)  // imports from constants
 *   .from("api_keys").select("id")                  // explicit single column
 *   .from("api_keys").select("exchange")            // any explicit column list
 *   .from("api_keys").insert({...})                 // writes never .select("*")
 *   .from("api_keys").delete()                      // writes never .select("*")
 *
 * Excluded from the scan:
 *   - analytics-service/**  (Python, service-role client, full access)
 *   - scripts/seed-full-app-demo.ts  (service-role client, bypasses RLS)
 *   - any .test.ts or .test.tsx file  (tests mock Supabase)
 *
 * If this test fails: find the offending call site, import
 * `API_KEY_USER_COLUMNS` from `@/lib/constants`, and project it instead of
 * `"*"`. See migration 027 for the full rationale.
 */

import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync, lstatSync, realpathSync } from "fs";
import { join, resolve } from "path";
import { API_KEY_USER_COLUMNS, API_KEY_USER_COLUMNS_ARR } from "./constants";

const SRC_ROOT = resolve(__dirname, "..");

function walk(dir: string, seen: Set<string> = new Set()): string[] {
  // Cycle guard via canonical path — handles symlink loops from monorepo
  // workspace links (e.g., pnpm, yarn workspaces) that would otherwise
  // infinite-loop the walker.
  const canonical = (() => {
    try {
      return realpathSync(dir);
    } catch {
      return dir;
    }
  })();
  if (seen.has(canonical)) return [];
  seen.add(canonical);

  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    // Skip node_modules, .next, dist, and test files
    if (
      entry === "node_modules" ||
      entry === ".next" ||
      entry === "dist" ||
      entry.endsWith(".test.ts") ||
      entry.endsWith(".test.tsx")
    ) {
      continue;
    }
    const full = join(dir, entry);
    // Use lstat so we can detect symlinks explicitly and still walk them
    // (via the canonical-path guard above) rather than silently following.
    const s = (() => {
      try {
        return lstatSync(full);
      } catch {
        return null;
      }
    })();
    if (!s) continue;
    if (s.isDirectory() || s.isSymbolicLink()) {
      out.push(...walk(full, seen));
    } else if (
      entry.endsWith(".ts") ||
      entry.endsWith(".tsx") ||
      entry.endsWith(".js") ||
      entry.endsWith(".jsx")
    ) {
      out.push(full);
    }
  }
  return out;
}

// Regex #1 — literal `.from("api_keys").select("*")`.
// Tolerates single, double, or backtick quotes, and whitespace/newlines
// between method-call parts (multi-line fluent chains). Uses `\s` which
// matches newlines, so no /s flag needed. `/g` flag lets the test
// surface every offender per file via matchAll instead of only the first.
const FORBIDDEN_WILDCARD = /\.from\s*\(\s*["'`]api_keys["'`]\s*\)\s*\.select\s*\(\s*["'`]\*["'`]\s*\)/g;

// Regex #2 — PostgREST embed syntax `.select("..., api_keys(*), ...")`.
// This form exposes encrypted columns via a join from another table
// (e.g., `supabase.from("strategies").select("*, api_keys(*)")`). Must
// also be banned because PostgREST applies the column grants to the
// embedded resource just like a direct projection.
//
// The optional `(?:![a-zA-Z0-9_]+)?` group also catches PostgREST
// *hint*-join syntax — `api_keys!inner(*)`, `api_keys!left(*)`, and
// constraint-name hints like `api_keys!fk_strategies_api_key_id(*)` — all
// of which embed the full `*` projection just like the plain `api_keys(*)`
// form. Without the hint group this guard is blind to a whole syntax
// family that two live call sites already use (with explicit columns), so
// a future `api_keys!inner(*)` regression would slip past the scan.
const FORBIDDEN_EMBED =
  /\.select\s*\(\s*["'`][^"'`]*api_keys(?:![a-zA-Z0-9_]+)?\s*\(\s*\*\s*\)[^"'`]*["'`]/g;

describe("SEC-005: api_keys column projection", () => {
  it("API_KEY_USER_COLUMNS constant is defined and excludes encrypted columns", () => {
    expect(API_KEY_USER_COLUMNS).toBeDefined();
    expect(typeof API_KEY_USER_COLUMNS).toBe("string");

    // Must NOT include any encrypted column
    expect(API_KEY_USER_COLUMNS).not.toContain("api_key_encrypted");
    expect(API_KEY_USER_COLUMNS).not.toContain("api_secret_encrypted");
    expect(API_KEY_USER_COLUMNS).not.toContain("passphrase_encrypted");
    expect(API_KEY_USER_COLUMNS).not.toContain("dek_encrypted");
    expect(API_KEY_USER_COLUMNS).not.toContain("nonce");

    // Must include the columns the app actually reads
    expect(API_KEY_USER_COLUMNS).toContain("id");
    expect(API_KEY_USER_COLUMNS).toContain("exchange");
    expect(API_KEY_USER_COLUMNS).toContain("label");
    expect(API_KEY_USER_COLUMNS).toContain("is_active");
  });

  // Phase 167.1.2 plan 04 (D-11, D-05). Migration 20260925120000 GRANTs SELECT
  // on the three account-identity columns to authenticated. The key list
  // projects API_KEY_USER_COLUMNS, and both key cards read the duplicate marker
  // from that projection (accountShareNote), so a column missing here means the
  // card can never show a duplicate: the list reads undefined and says nothing.
  it("projects the account-share marker and the departed-history flag", () => {
    const cols = API_KEY_USER_COLUMNS.split(", ");
    expect(cols).toContain("account_shared_with_api_key_id");
    expect(cols).toContain("account_share_kind");
    expect(cols).toContain("history_inclusion");
    // The literal type restates the projection by hand; keep it equal to the
    // tuple so the type cannot drift from what is actually selected.
    expect(API_KEY_USER_COLUMNS).toBe(API_KEY_USER_COLUMNS_ARR.join(", "));
  });

  // Phase 164.6.6.2.1 plan 15 (D-07, D-17). Migration 20261010120000 GRANTs
  // SELECT on the native unit, the native balance and the stored close day to
  // authenticated. The key card reads all three from this projection, so a
  // column missing here means a BTC key can never show its balance: the list
  // reads undefined and the card falls back to a dollar figure or a dash.
  it("projects the native unit, the native balance and the stored close day", () => {
    const cols = API_KEY_USER_COLUMNS.split(", ");
    expect(cols).toContain("account_currency");
    expect(cols).toContain("account_balance_native");
    expect(cols).toContain("account_balance_usdt_close_date");
    // The three joined as a unit; none of them is an encrypted column.
    expect(API_KEY_USER_COLUMNS).toBe(API_KEY_USER_COLUMNS_ARR.join(", "));
  });

  // Phase 224 (DEAD-04). The two per-key reconstruct columns
  // (history_reconstructed_at, history_reconstruct_attempts) were dropped by the
  // Phase 224 migration, once the Overview's "history could not be rebuilt" note
  // that read them was deleted. A PostgREST select that names a dropped column
  // fails the WHOLE owner key list, not just that column, so the owner projection
  // must never name them again. This ships ahead of the drop (PR-1 before PR-2).
  it("projects no api_keys column that the Phase 224 migration drops", () => {
    const cols = API_KEY_USER_COLUMNS.split(", ");
    for (const dropped of [
      "history_reconstructed_at",
      "history_reconstruct_attempts",
    ]) {
      expect(
        cols,
        `${dropped} is dropped by the Phase 224 migration: a select of a dropped column fails the whole owner key list`,
      ).not.toContain(dropped);
    }
    expect(API_KEY_USER_COLUMNS).toBe(API_KEY_USER_COLUMNS_ARR.join(", "));
  });

  // Phase 225 plan 15 (CONN-03). Plan 01's migration 20261123180000 added
  // api_keys.venue_server and granted it to nobody. Plan 13's migration
  // 20261125132334 reversed that on purpose (founder 2026-11-25, "Owner-only
  // read"): the account identity is server-aware (CONTEXT Q6), so the TS twin of
  // account_identity_tokens reads the column, and the grant now exists. The
  // allowlist must carry it: a missing entry silently merges two servers of one
  // login into one account. The live grant is checked by sec-005-live-probe.
  it("projects api_keys.venue_server (the owner reads it since plan 13's grant)", () => {
    expect(API_KEY_USER_COLUMNS_ARR).toContain("venue_server");
    expect(API_KEY_USER_COLUMNS.split(", ")).toContain("venue_server");
  });

  // Phase 294 (KEY-02 / KEY-01). Migration 20261221120000 GRANTs SELECT on
  // api_keys.deleted_at (the tombstone) and reconnected_at (the reconnect stamp)
  // to authenticated. A key list that omits deleted_at cannot tell a deleted key
  // from a disconnected one and offers Reconnect on it.
  it("projects the tombstone state and the reconnect stamp", () => {
    const cols = API_KEY_USER_COLUMNS.split(", ");
    expect(cols).toContain("deleted_at");
    expect(cols).toContain("reconnected_at");
    expect(API_KEY_USER_COLUMNS).toBe(API_KEY_USER_COLUMNS_ARR.join(", "));
  });

  it("no source file uses .from(\"api_keys\").select(\"*\") or api_keys(*) embed", () => {
    const files = walk(SRC_ROOT);
    const offenders: Array<{ file: string; snippet: string; kind: string }> = [];

    function collect(
      file: string,
      content: string,
      regex: RegExp,
      kind: string,
    ): void {
      for (const match of content.matchAll(regex)) {
        const idx = match.index ?? content.indexOf(match[0]);
        const line = content.slice(0, idx).split("\n").length;
        offenders.push({
          file: `${file.replace(SRC_ROOT + "/", "src/")}:${line}`,
          snippet: match[0].replace(/\s+/g, " "),
          kind,
        });
      }
    }

    for (const file of files) {
      const content = readFileSync(file, "utf8");
      collect(file, content, FORBIDDEN_WILDCARD, "wildcard");
      collect(file, content, FORBIDDEN_EMBED, "embed");
    }

    if (offenders.length > 0) {
      const lines = offenders
        .map((o) => `  - [${o.kind}] ${o.file}: ${o.snippet}`)
        .join("\n");
      throw new Error(
        `SEC-005 violation: ${offenders.length} source file(s) project ` +
          `api_keys encrypted columns via wildcard or embed. After migration ` +
          `027 these will silently return NULL for the revoked columns and ` +
          `break the UI.\n` +
          `Fix: replace with .select(API_KEY_USER_COLUMNS) from ` +
          `@/lib/constants. For PostgREST embeds, project explicit columns ` +
          `instead of api_keys(*).\n\nOffenders:\n${lines}`,
      );
    }

    expect(offenders.length).toBe(0);
  });

  it("FORBIDDEN_EMBED matches PostgREST hint-join syntax (api_keys!inner(*)) and plain embed, but not explicit-column hint joins", () => {
    // The embed guard must catch every `api_keys(*)` projection form,
    // including PostgREST hint joins (`!inner`, `!left`, constraint-name
    // hints), because each one returns the full encrypted-column set.
    const mustMatch = [
      `.select("*, api_keys(*)")`,
      `.select("id, api_keys!inner(*)")`,
      `.select("api_keys!left(*)")`,
      `.select("api_keys!fk_strategies_api_key_id(*)")`,
    ];
    for (const s of mustMatch) {
      FORBIDDEN_EMBED.lastIndex = 0;
      expect(FORBIDDEN_EMBED.test(s)).toBe(true);
    }

    // The two live, safe call sites project explicit columns through the
    // same hint-join syntax. They must NOT trip the guard — otherwise the
    // file-scan above would false-positive on real production lines.
    // (src/app/api/cron/sync-funding/route.ts and
    //  src/app/api/cron/reconcile-strategies/route.ts respectively.)
    const mustNotMatch = [
      `api_keys!inner(exchange, is_active)`,
      `api_keys!inner(exchange, is_active, last_sync_at)`,
    ];
    for (const s of mustNotMatch) {
      FORBIDDEN_EMBED.lastIndex = 0;
      expect(FORBIDDEN_EMBED.test(s)).toBe(false);
    }
  });
});
