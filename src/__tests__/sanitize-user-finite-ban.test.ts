import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

/**
 * Phase 249 TESTLANES (LANE-01): `sanitize_user` bans an erased account until
 * ONE finite far-future instant, never until 'infinity'.
 *
 * The ruling (CONTEXT "LANE-01 sanitize_user P916", relayed by the main session
 * 2026-12-01, verbatim): "Take option C. This is a root-cause product fix,
 * which is house policy, so it needs no founder escalation."
 *
 * WHY 'infinity' IS A DEFECT, not a style choice. GoTrue reads `banned_until`
 * into a Go time value and cannot read an infinite timestamp. For an erased
 * user the admin get-user read fails, and the admin user listing fails for every
 * caller once one such row exists. Measured on the local-stack lane on
 * 2026-12-01: a finite far-future value on the same row was read normally.
 * (Verdict only; no log specimen is quoted here.)
 *
 * WHY THE BODY IS COMMENT-STRIPPED BEFORE MATCHING. The migration header, the
 * in-body comment above the ban, the self-verify's own messages and the manual
 * rollback all legitimately NAME the old value. Only the executable text may
 * not carry it, so every predicate runs on the text with `--` comments removed.
 *
 * WHY THE LATEST DEFINITION IS RESOLVED BY FILENAME. A future migration that
 * re-bases `sanitize_user` onto an older body would bring the infinite ban back
 * without touching this migration. The pin therefore follows whichever
 * top-level migration defines the function last, not a hard-coded file name.
 * The manual rollbacks under `down/` are never candidates.
 *
 * BACKSTOP. The behavioural proof is the unchanged P916 arm in
 * `src/__tests__/sanitize-user-rpc.test.ts`, which reads the erased user back
 * through GoTrue on the live-DB lane. This file is the text pin that fails
 * earlier, in the plain vitest run.
 */

const MIGRATIONS_DIR = join(process.cwd(), "supabase", "migrations");
const SNAPSHOT = join(
  process.cwd(),
  "supabase",
  "schema",
  "functions",
  "sanitize_user.sql",
);

const FINITE_LITERAL = "9999-12-31 00:00:00+00";
const DEFINITION_RE =
  /create\s+or\s+replace\s+function\s+(?:"?public"?\.)?"?sanitize_user"?\s*\(/i;
const EXEMPTION =
  "PERFORM set_config('quantalyze.sanitize_in_progress', 'on', true);";

function stripComments(sql: string): string {
  return sql.replace(/--[^\n]*/g, "");
}

/** Top-level `*.sql` files (never `down/`) whose executable text defines the function. */
function candidates(): string[] {
  return readdirSync(MIGRATIONS_DIR, { withFileTypes: true })
    .filter((e) => e.isFile() && e.name.endsWith(".sql"))
    .map((e) => e.name)
    .filter((name) =>
      DEFINITION_RE.test(
        stripComments(readFileSync(join(MIGRATIONS_DIR, name), "utf8")),
      ),
    )
    .sort();
}

function latestDefinition(): string {
  const all = candidates();
  expect(all.length, "no migration defines sanitize_user").toBeGreaterThan(0);
  return all[all.length - 1];
}

/** The comment-stripped function statement: from the CREATE to its closing dollar-quote. */
function functionBody(text: string): string {
  const stripped = stripComments(text);
  const start = DEFINITION_RE.exec(stripped);
  expect(start, "no sanitize_user definition in this text").not.toBeNull();
  const fromCreate = stripped.slice(start!.index);
  const tag = /\bAS\s+(\$[A-Za-z_]*\$)/.exec(fromCreate);
  expect(tag, "no dollar-quote opening after the definition").not.toBeNull();
  const open = tag!.index + tag![0].length;
  const close = fromCreate.indexOf(tag![1], open);
  expect(close, "no closing dollar-quote").toBeGreaterThan(-1);
  return fromCreate.slice(0, close + tag![1].length);
}

/** Exactly one ban assignment, it is the finite literal, and no 'infinity' anywhere. */
function bansFinite(body: string): boolean {
  const matches = [...body.matchAll(/banned_until\s*=\s*'([^']*)'::timestamptz/g)];
  return (
    matches.length === 1 &&
    matches[0][1] === FINITE_LITERAL &&
    !/'infinity'/i.test(body)
  );
}

function keepsExemption(body: string): boolean {
  return body.split(EXEMPTION).length - 1 === 1;
}

function calibrate(
  label: string,
  mutate: (s: string) => string,
  predicate: (s: string) => boolean,
  text: string,
): void {
  const mutant = mutate(text);
  expect(
    mutant,
    `CALIBRATION ${label}: the mutation produced an identical string, so the twin proves nothing`,
  ).not.toBe(text);
  expect(
    predicate(text),
    `${label}: the predicate is FALSE on the real text`,
  ).toBe(true);
  expect(
    predicate(mutant),
    `CALIBRATION ${label}: the predicate did NOT flip on the mutant, it cannot fail, so it is not evidence`,
  ).toBe(false);
}

describe("sanitize_user bans an erased account until a finite instant (Phase 249 TESTLANES, LANE-01)", () => {
  it("S0 reads top-level migrations only; the manual rollbacks under down/ are not candidates", () => {
    const entries = readdirSync(MIGRATIONS_DIR, { withFileTypes: true });
    const down = entries.find((e) => e.name === "down");
    expect(down, "supabase/migrations/down is missing").toBeDefined();
    expect(down!.isDirectory()).toBe(true);
    const all = candidates();
    expect(all).not.toContain("down");
    expect(all.length).toBeGreaterThan(0);
  });

  it("S1 the latest sanitize_user definition bans until 9999-12-31 and never writes infinity", () => {
    const latest = latestDefinition();
    const body = functionBody(readFileSync(join(MIGRATIONS_DIR, latest), "utf8"));
    expect(
      bansFinite(body),
      `${latest}: sanitize_user must write banned_until = '${FINITE_LITERAL}'::timestamptz exactly once and never 'infinity' (GoTrue cannot read an infinite ban)`,
    ).toBe(true);
  });

  it("S2 the generated snapshot carries the same finite ban and names that migration as its source", () => {
    const latest = latestDefinition();
    const snapshot = readFileSync(SNAPSHOT, "utf8");
    expect(
      bansFinite(functionBody(snapshot)),
      "supabase/schema/functions/sanitize_user.sql does not carry the finite ban; run npm run schema:functions",
    ).toBe(true);
    const source = /^-- source migration: (.+)$/m.exec(snapshot);
    expect(source, "the snapshot has no `-- source migration:` line").not.toBeNull();
    expect(source![1].trim()).toBe(latest);
  });

  it("S3 calibration: putting infinity back turns the ban predicate red", () => {
    const latestBody = functionBody(
      readFileSync(join(MIGRATIONS_DIR, latestDefinition()), "utf8"),
    );
    calibrate(
      "infinite ban",
      (b) =>
        b.replace(
          "'9999-12-31 00:00:00+00'::timestamptz",
          "'infinity'::timestamptz",
        ),
      bansFinite,
      latestBody,
    );
  });

  it("S4 the deletion-cascade exemption signal survives the re-base", () => {
    const latestBody = functionBody(
      readFileSync(join(MIGRATIONS_DIR, latestDefinition()), "utf8"),
    );
    expect(
      keepsExemption(latestBody),
      "sanitize_user must set quantalyze.sanitize_in_progress exactly once, or the deletion-cascade guards refuse the erasure",
    ).toBe(true);
    calibrate(
      "exemption signal",
      (b) => b.replace(EXEMPTION, ""),
      keepsExemption,
      latestBody,
    );
  });
});
