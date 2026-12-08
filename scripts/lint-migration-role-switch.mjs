#!/usr/bin/env node
/**
 * Role-switch migration refusal - Phase 278 MIGRATIONLINT, DEBT-11,
 * [249-MIGRATION-ROLE-SWITCH-GUARD].
 *
 * WHY THIS EXISTS. A merge that touches `supabase/migrations/**` applies to
 * shared TEST and then to PRODUCTION with no human gate between (REQUIREMENTS
 * V-3), so the last check on a migration's text is the one that runs on the pull
 * request. Phase 249 LANE-04 measured two shapes that kill the database BACKEND
 * (a crash, not an error) on PRODUCTION's image `17.6.1.104`:
 *   V1  a `postgres` session that switches role (`SET [LOCAL] ROLE <x>`) and is
 *       then REFUSED EXECUTE on a function crashed the backend, 3 of 3 runs.
 *   V3  `GRANT <role> TO CURRENT_USER` in a `postgres` session crashed the
 *       backend on BOTH images, `.104` and `.113`, 3 of 3 runs, with nothing
 *       after it.
 * A backend crash inside an auto-applying migration is a PRODUCTION outage that
 * a reviewer was never asked to catch. This gate refuses the shapes at author
 * time. Zero such statements exist in the corpus today, so it starts at zero and
 * stays there.
 *
 * -- WHAT IS REFUSED, stated precisely -----------------------------------------
 *   R1  `SET [SESSION|LOCAL] ROLE <x>`, also `SET role = <x>`, `SET role TO <x>`
 *       and the quoted `"role"` spelling, at top level, inside a `DO` body, and
 *       inside a `CREATE FUNCTION` body (dollar-quote interiors are scanned as
 *       code, because a stored body runs on PRODUCTION's image when it is called;
 *       a body written as a SINGLE-QUOTED literal, `DO '...' [LANGUAGE x]`,
 *       `DO LANGUAGE x '...'` or `AS '...'`, has its text classified with every
 *       rule here, on its own (an `E` body after its backslash escapes are
 *       decoded); so does a body nested in a dynamic EXECUTE literal),
 *       and as a clause (`CREATE FUNCTION ... SET role = ...`,
 *       `ALTER ROLE ... SET role ...`). ANY target role counts: a static scan
 *       cannot know which roles are refused EXECUTE on which functions.
 *       `UPDATE t SET role = ...` and `... DO UPDATE SET role = ...` are column
 *       assignments, not switches, and are not refused.
 *   R2  `set_config('role', ...)`, and a `set_config` whose first argument is not
 *       one plain string literal (a variable target could be `'role'`).
 *       ⚠️ R2 is REQUIREMENT TEXT (DEBT-11), not a measured crash. The only
 *       `set_config('role', ...)` shape Phase 249 measured was the PostgREST
 *       `authenticator` one, which did not crash on either image; a
 *       `postgres`-session `set_config('role', ...)` is ASSUMED to follow V1.
 *   R3  a dynamic `EXECUTE` whose literal text carries a role switch or a
 *       `set_config` role call (R1 and R2 spelled dynamically). That includes a
 *       literal that ENDS at ROLE with the target concatenated on
 *       (`EXECUTE 'SET LOCAL ROLE ' || quote_ident(r)`, `concat('SET ROLE ', r)`):
 *       the switch keyword is literal text, so the unknown target does not matter.
 *   R4  `GRANT <role> TO CURRENT_USER` or `TO CURRENT_ROLE` (the two are
 *       synonyms): no `ON` clause, so it is a role grant and not a privilege
 *       grant. At top level, in a body, or in an `EXECUTE` literal. UNCONDITIONAL,
 *       because V3 crashed with nothing after it.
 *
 * -- "FOLLOWED BY A POSSIBLY REFUSED FUNCTION CALL" (R1, R2, R3) ---------------
 * A switch is refused unless EVERY statement between it and the next scope end
 * (`RESET ROLE`, or `SET [SESSION|LOCAL] ROLE NONE`) is a privilege GRANT or
 * REVOKE, meaning a statement that begins with GRANT or REVOKE and carries an
 * `ON` token. Neither can invoke a function, and that keeps the documented remedy
 * `SET ROLE <grantor>; REVOKE ... ON ...; RESET ROLE;` legal. Anything else can
 * reach a function with no call token in sight (a trigger, a policy qualifier, a
 * column default), so it is refused. A switch that is never closed in the file
 * counts as followed, because the scan cannot see what runs next in the session.
 * The scope check is TEXTUAL, never control flow. Inside one dynamic EXECUTE
 * literal the same rule applies to the literal's own `;`-segments after the
 * switch (up to a scope end inside the literal): a statement there that is not a
 * privilege GRANT or REVOKE is refused as `statement-between`, whatever follows
 * the EXECUTE.
 *
 * -- IT IS A MECHANISM, NOT A PRAGMA ----------------------------------------
 * There is NO opt-out marker of any kind here: no `lint-disable` directive, no
 * `role-switch: allow` header, no `noqa` comment, no baseline, no ledger, no
 * allowlist, and `--baseline` is an unknown argument. That absence is a
 * DECISION, not an omission, and it is the one the sibling
 * `lint-migration-data-dependence.mjs` records: an escape hatch is something a
 * person must remember to claim, under exactly the deploy pressure that makes
 * people claim things, and a refusal that fires on the pull request cannot be
 * forgotten and cannot be claimed. Narrowing this rule later is a FOUNDER
 * RULING recorded where the phase is recorded, never a marker in a migration.
 * A red shape carrying marker-shaped comments is still refused (a fixture pins
 * that).
 *
 * -- HERMETIC --------------------------------------------------------------
 * Node builtins only. No database, no container, no secret, no network. That is
 * what earns it a place in `sql-gate-lint`, the job the `frontend` aggregator
 * gates with NO tolerance.
 *
 * THIS REPOSITORY IS PUBLIC and the Actions log is world-readable. Every message
 * printed here carries FILE NAMES, LINE NUMBERS, RULE IDS and COUNTS only - never
 * statement text, never an identifier from the migration, never a dollar-quote
 * tag.
 *
 * -- CORPUS ------------------------------------------------------------------
 * The top-level `supabase/migrations/*.sql`, the same corpus the data-dependence
 * linter reads. `supabase/migrations/down/` is NOT scanned: those files never
 * auto-apply.
 *
 * -- LEXING: BORROWED, NOT RE-INVENTED --------------------------------------
 * `maskSql` (scripts/lint-sql-gates.mjs) blanks comments and string literals
 * INCLUDING their quotes, blanks dollar-quote delimiters and keeps the interior
 * as code, and preserves length, so offsets and line numbers survive.
 * `dollarBodyRanges` (scripts/extract-reference-inserts.mjs) says where each
 * dollar-quoted body starts, which is a statement boundary for the first-word
 * test below. A third lexer here would be a second place the classification can
 * drift, which is the defect class the whole 164.x programme exists for.
 *
 * -- KNOWN LIMITATIONS, STATED RATHER THAN HIDDEN ---------------------------
 * 1. Variable indirection is invisible: `v := 'SET ROLE x'; EXECUTE v;`. The
 *    masked scan blanks literals, and unmasking them would make a RAISE message
 *    quoting `SET ROLE` trip the gate. The same shape of gap is stated by the
 *    sibling linter.
 * 2. A `format()` whose role text comes from a variable is missed
 *    (`EXECUTE format('%s', v)`). Only literal text is read.
 * 3. A switch quoted inside a dollar-quoted PROSE string (`COMMENT ... IS $c$ ...
 *    $c$`) is seen as code, because dollar-quote interiors are code here.
 * 4. The scope check is TEXTUAL, not control flow. A reset inside an `IF` ends
 *    the scope for the scan, which biases toward ALLOWING. A stray `END IF;`
 *    between the switch and its reset counts as a statement, `COMMIT` and
 *    `RESET ALL` are not scope ends, and a dynamic switch is closed only by a
 *    STATIC scope end; those bias toward refusing.
 * 5. `SET ROLE 'none'` with a quoted none is blanked by the lexer, so it is not
 *    seen as a scope end and is treated as a switch. It over-refuses.
 * 6. A `;` inside a quoted string nested in a dynamic literal splits that
 *    literal into segments.
 * 7. The statement-first-word exemption (`UPDATE`/`INSERT`/`MERGE`/`WITH` own a
 *    `SET role` as a column assignment) refuses an `INSERT ... SELECT` that
 *    carries a `CASE ... THEN` before `ON CONFLICT ... DO UPDATE SET role`,
 *    because THEN starts a statement for the scan. Rewrite it as a CTE.
 * 8. A named-role grant carrying `GRANTED BY CURRENT_USER` is refused by R4.
 * 9. OUT OF SCOPE, UNMEASURED, so NOT refused and never put in a green fixture:
 *    `GRANT <role> TO <named role>`, `TO SESSION_USER`, `SET SESSION
 *    AUTHORIZATION` and `set_config('session_authorization', ...)`. Phase 249
 *    measured none of them and DEBT-11 does not name them. In a `postgres`-run
 *    migration a named-role membership grant may be the same act as
 *    `TO CURRENT_USER`; nothing measured says it is safe.
 * 10. `supabase/migrations/down/` is not scanned.
 * 11. A single-quoted body is found by the keyword before its opening quote:
 *     `DO` (optionally followed by `LANGUAGE <word | "quoted" | 'literal'>`, which
 *     DO accepts on either side of the body) or `AS`, with an optional `E` or `U&`
 *     prefix on the quote. An `E` body is decoded the way PostgreSQL reads it for
 *     classification: `\'` and `\\` become the character, `\n \r \t \b \f` become
 *     one space, any other `\c` becomes `c`; an octal, `\xHH` or `\uXXXX` escape
 *     is NOT decoded. A `U&` body is read as an ordinary literal, so a `\XXXX`
 *     escape inside it is not decoded either. A body whose quote follows a
 *     comment is not read. A body nested in a dynamic EXECUTE literal
 *     (`EXECUTE 'DO ''...'''`, or a dollar-quoted body inside the literal) is read
 *     per literal; a body split over concatenated literals, or in a literal
 *     fragment that does not lex on its own, is not. The scope check stops at
 *     the body's edge: a body's switch is not closed by a RESET ROLE outside it,
 *     and a reset inside a body does not close a switch outside it.
 *
 * The EXACT commands CI runs, and the exact commands a developer runs locally:
 *
 *     node scripts/lint-migration-role-switch.mjs --self-test
 *     node scripts/lint-migration-role-switch.mjs
 */
import { readFileSync, readdirSync, existsSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { basename, dirname, join, relative, resolve } from "node:path";
import { maskSql } from "./lint-sql-gates.mjs";
import { dollarBodyRanges } from "./extract-reference-inserts.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(HERE, "..");
export const DEFAULT_MIGRATIONS = join(REPO_ROOT, "supabase", "migrations");
export const FIXTURE_DIR = "scripts/lint-migration-role-switch-fixtures";

/**
 * A path fit to PRINT. This repository is public and the Actions log is
 * world-readable, and an absolute path on a developer's machine carries the
 * LOCAL USERNAME in it - so a path that escapes the repository is reduced to its
 * basename rather than printed whole. `rel` returns the absolute path in that
 * case, which is correct for OPENING a file and wrong for printing one.
 */
const relPrintable = (p) => {
  const r = relative(REPO_ROOT, String(p));
  return !r || r.startsWith("..") ? `<outside the repository>/${basename(String(p))}` : r;
};

// ---------------------------------------------------------------------------
// The rule table. One entry per REFUSAL; each ships a red and a green fixture,
// and the self-test proves both directions before any corpus is scanned.
// ---------------------------------------------------------------------------

/** @type {Array<{id:string, title:string, why:string}>} */
export const REFUSALS = [
  {
    id: "R1-set-role",
    title: "a role switch followed by a statement that can reach a refused function",
    why:
      "Phase 249 V1 measured a `postgres` session that switches role and is then refused EXECUTE on a function killing the database backend on production's image (3 of 3 runs). The migration auto-applies to production with no human gate, so the shape is refused before it merges.",
  },
  {
    id: "R2-set-config-role",
    title: "a set_config call that can switch role, followed by a statement that can reach a refused function",
    why:
      "R2 is requirement text from DEBT-11, not a measured crash: the only `set_config('role', ...)` shape Phase 249 measured was the PostgREST `authenticator` shape, which did not crash. A `postgres`-session `set_config('role', ...)` is assumed to follow V1 (a refused EXECUTE after a role switch kills the backend on production's image), and a variable target could be `'role'`.",
  },
  {
    id: "R3-execute-role-switch",
    title: "a dynamic EXECUTE whose text switches role",
    why:
      "R3 is R1 and R2 spelled dynamically: the masked scan cannot see a literal's interior, so the literal text is read from the original source. Without it a switch written as EXECUTE 'SET ROLE ...' walks past R1 and R2 and reaches the same crash (Phase 249 V1).",
  },
  {
    id: "R4-grant-role-to-current-user",
    title: "a role granted to CURRENT_USER or CURRENT_ROLE",
    why:
      "Phase 249 V3 measured `GRANT <role> TO CURRENT_USER` in a `postgres` session killing the database backend on BOTH images, `17.6.1.104` and `17.6.1.113`, 3 of 3 runs, with nothing after it. It is therefore refused unconditionally, not by a scope rule. A GRANT with an ON clause is a privilege grant and is never refused.",
  },
];

/**
 * PINNED REFUSAL FLOOR.
 *
 * The runner gates on `REFUSALS.length < REFUSALS_FLOOR`, so a refusal deleted
 * to clear a red reddens CI with no vitest involved. By construction a floor
 * set BELOW the table is invisible to it - that stale-low direction is caught
 * one layer up by the contract test, the two-floors-two-layers shape CLAUDE.md
 * records for the mutation runner.
 *
 * Raise it when the table grows durably. Never lower it to clear a red.
 */
export const REFUSALS_FLOOR = 4;

/**
 * The self-test corpus. A leg names a fixture basename and what it proves. Every
 * entry in REFUSALS must be carried by at least one red leg AND at least one
 * green leg - `selfTest` asserts that rather than trusting this table's shape.
 * `via` must appear on at least one refusal of a red leg; `count` is the exact
 * number of refusals under the leg's rule.
 *
 * @type {Array<{fixture:string, colour:"red"|"green", rule:string|null, via?:string, count?:number, why:string}>}
 */
export const SELF_TEST_LEGS = [
  {
    fixture: "r1-set-role.red.sql",
    colour: "red",
    rule: "R1-set-role",
    via: "statement-between",
    count: 1,
    why: "the canonical shape: a switch, a SELECT that can call a function, then the reset.",
  },
  {
    fixture: "r1-statement-between-privileges.red.sql",
    colour: "red",
    rule: "R1-set-role",
    via: "statement-between",
    count: 2,
    why: "the scope rule biting from both sides of the remedy: a SELECT after a privilege REVOKE, and an ON-less role REVOKE (a membership change) where only privilege statements are allowed.",
  },
  {
    fixture: "r1-set-role.green.sql",
    colour: "green",
    rule: "R1-set-role",
    why: "both corpus false-positive shapes (UPDATE ... SET role, DO UPDATE SET role), a CTE and a body spelling of the same assignment, a message string and two comments naming the switch, an ALTER COLUMN, a function clause setting another parameter, two switches closed at once, and two `E` bodies carrying `\\n` and `\\'` escapes (a column assignment, and a switch closed on the next line).",
  },
  {
    fixture: "r1-privilege-statements-only.green.sql",
    colour: "green",
    rule: "R1-set-role",
    why: "the documented remedy: SET ROLE <grantor>; privilege GRANT/REVOKE statements only; RESET ROLE (or SET ROLE NONE). This is the CONTEXT scope rule, not the stricter empty-slice rule.",
  },
  {
    fixture: "r1-set-role-shapes.red.sql",
    colour: "red",
    rule: "R1-set-role",
    via: "statement-between",
    count: 11,
    why: "every spelling: `role =`, `role TO`, quoted \"role\", a quoted target (which the lexer blanks with its quotes), a DO body, a CREATE FUNCTION body, a dollar-quoted EXECUTE, the two clause-level forms, and a canonical switch wrapped in marker-shaped comments. A spelling the pattern stops seeing changes the count.",
  },
  {
    fixture: "r1-single-quoted-body.red.sql",
    colour: "red",
    rule: "R1-set-role",
    via: "statement-between",
    count: 14,
    why: "a switch inside a body written as a plain string literal, which the lexer blanks: a `DO '...'` block, a multi-line `DO LANGUAGE ... '...'` block, a `CREATE FUNCTION ... AS '...'` body that resets after a call, four DO blocks with the LANGUAGE clause after the body (one on a single line, one multi-line) or a quoted or literal language name before it, a `U&'...'` and an `E'...'` body, `E` bodies whose lines are split by a `\\n` escape (a DO and a function body), and a DO body nested in a dynamic EXECUTE literal (doubled quotes, a dollar-quote, and an `E` literal with backslash-escaped quotes).",
  },
  {
    fixture: "r1-set-role-unclosed.red.sql",
    colour: "red",
    rule: "R1-set-role",
    via: "unclosed",
    count: 1,
    why: "a switch with no scope end anywhere after it is treated as followed by a call.",
  },
  {
    fixture: "r2-set-config-role.red.sql",
    colour: "red",
    rule: "R2-set-config-role",
    via: "unclosed",
    count: 3,
    why: "a 'role' literal, a 'role' literal behind pg_catalog inside a body, and a variable target with no reset after it (a variable could be 'role').",
  },
  {
    fixture: "r2-set-config-role.green.sql",
    colour: "green",
    rule: "R2-set-config-role",
    why: "set_config of other parameters, bare and pg_catalog-qualified, and a role set_config closed by the very next statement.",
  },
  {
    fixture: "r3-execute-role-switch.red.sql",
    colour: "red",
    rule: "R3-execute-role-switch",
    via: "unclosed",
    count: 10,
    why: "ten dynamic spellings: a plain literal, a format() template, the switch as a format() argument, a concatenation, a segment after a semicolon, RETURN QUERY EXECUTE, FOR ... IN EXECUTE, a set_config role call with doubled quotes, and a literal that ends at ROLE with the target concatenated on (a || operator, and a concat() argument).",
  },
  {
    fixture: "r3-execute-statement-between.red.sql",
    colour: "red",
    rule: "R3-execute-role-switch",
    via: "statement-between",
    count: 3,
    why: "a switch and a non-privilege statement inside ONE EXECUTE literal, each followed by a static RESET ROLE that looks like the remedy: a plain literal, a format() template, and a privilege REVOKE followed by a SELECT.",
  },
  {
    fixture: "r3-execute-role-switch.green.sql",
    colour: "green",
    rule: "R3-execute-role-switch",
    why: "dynamic EXECUTE statements that are not switches (one with a comment inside it naming a switch, one whose literal only mentions SET ROLE mid-statement), the EXECUTE privilege statements, the trigger EXECUTE FUNCTION, and a dynamic switch closed by the very next statement.",
  },
  {
    fixture: "r4-grant-role-to-current-user.red.sql",
    colour: "red",
    rule: "R4-grant-role-to-current-user",
    via: "role-grant",
    count: 6,
    why: "a role granted to CURRENT_USER at top level, to current_role with a list, inside a DO body, inside a dynamic EXECUTE literal, and through an EXECUTE inside a single-quoted DO body, and inside an `E` DO body split by a `\\n` escape. Unconditional: V3 crashed with nothing after it.",
  },
  {
    fixture: "r4-grant-role-to-current-user.green.sql",
    colour: "green",
    rule: "R4-grant-role-to-current-user",
    why: "privilege grants to CURRENT_USER and to a named role: an ON clause makes each a privilege grant, never a role grant. Carries no named-role membership grant (unmeasured, out of scope).",
  },
];

// ---------------------------------------------------------------------------
// Lexical helpers.
// ---------------------------------------------------------------------------

function lineIndexer(src) {
  const starts = [0];
  for (let i = 0; i < src.length; i++) if (src[i] === "\n") starts.push(i + 1);
  return (idx) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= idx) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };
}

/** Statements whose `SET role = ...` is a column assignment, not a switch. */
const ASSIGN_STMT = new Set(["UPDATE", "INSERT", "MERGE", "WITH"]);

/**
 * A role switch in MASKED code: `SET [SESSION|LOCAL] ROLE <x>` (x is not NONE),
 * or the `role =` / `role TO` spellings, with `"role"` optionally quoted.
 */
const SWITCH_RE =
  /\bSET\s+(?:(?:SESSION|LOCAL)\s+)?(?:"?role"?\s*(?:=|\bTO\b)|"?role"?\s+(?!NONE\b)(?!=)(?!TO\b)\S)/gi;

/** The two spellings that end a switch's scope. */
const SCOPE_END_RE = /\bRESET\s+ROLE\b|\bSET\s+(?:(?:SESSION|LOCAL)\s+)?"?ROLE"?\s+NONE\b/gi;

/** Words after which a new statement starts inside a procedural body. */
const BOUNDARY_WORD_RE = /\b(?:THEN|ELSE|BEGIN|LOOP|EXECUTE)\b/gi;

const GRANT_RE = /(?<![A-Za-z0-9_$.])GRANT\b/gi;
const EXECUTE_RE = /(?<![A-Za-z0-9_$.])EXECUTE\b(?!\s+(?:ON|FUNCTION|PROCEDURE|ROUTINE)\b)/gi;
const SET_CONFIG_RE = /(?<![A-Za-z0-9_$])set_config\s*\(/gi;

/** The keywords after which a single-quoted literal is a procedural BODY. */
const QUOTED_BODY_RE = /(?<![A-Za-z0-9_$.])(?:DO|AS)\b/gi;

/** `DO LANGUAGE <name> '...'`: the name is a word, a "quoted" word or a literal. */
const DO_LANGUAGE_RE = /^LANGUAGE\s+(?:[A-Za-z_][A-Za-z0-9_]*|"[^"]*"|'(?:[^']|'')*')/i;

/**
 * The first word of the statement that contains `idx`, read from MASKED code.
 * A statement starts after the last `;`, after a THEN / ELSE / BEGIN / LOOP /
 * EXECUTE word, or at the start of a dollar-quoted body (its delimiter is blank
 * in masked code, so the offset itself is the boundary).
 *
 * @returns {{word:string|null, at:number}} `word` is null when nothing but the
 *   site itself stands between the boundary and `idx`.
 */
function statementFirstWord(m, idx, bodyStarts) {
  let b = idx === 0 ? 0 : m.lastIndexOf(";", idx - 1) + 1;
  for (const s of bodyStarts) if (s <= idx && s > b) b = s;
  const seg = m.slice(b, idx);
  let from = 0;
  for (const w of seg.matchAll(BOUNDARY_WORD_RE)) from = w.index + w[0].length;
  const w = /[A-Za-z_][A-Za-z0-9_]*/.exec(seg.slice(from));
  return w ? { word: w[0].toUpperCase(), at: b + from + w.index } : { word: null, at: idx };
}

/** A privilege GRANT or REVOKE: begins with GRANT or REVOKE and carries an `ON` token. */
const isPrivilegeStatement = (t) => /^(?:GRANT|REVOKE)\b/i.test(t) && /\bON\b/i.test(t);

/**
 * The scope check. From the end of the site's own statement to the first scope
 * end, every `;`-segment must be a privilege GRANT or REVOKE (it begins with
 * GRANT or REVOKE and carries an `ON` token). No scope end in the rest of the
 * file is `unclosed`.
 *
 * @returns {null|"statement-between"|"unclosed"} null means the site is safe
 */
function judgeScope(m, siteStart) {
  // From the site's START, never from the end of its match: `maskSql` blanks a
  // quoted target (`SET ROLE 'x';`), so a match can consume the statement's own
  // `;` and the scan would then judge the NEXT statement's scope.
  const semi = m.indexOf(";", siteStart);
  const from = semi === -1 ? m.length : semi + 1;
  const endRe = new RegExp(SCOPE_END_RE.source, "gi");
  endRe.lastIndex = from;
  const end = endRe.exec(m);
  if (end === null) return "unclosed";
  for (const seg of m.slice(from, end.index).split(";")) {
    const t = seg.trim();
    if (t === "") continue;
    if (!isPrivilegeStatement(t)) return "statement-between";
  }
  return null;
}

/**
 * Read the plain string literal that opens at `src[k]` (a `'`), with `''`
 * collapsed and, for an `E` literal, its backslash escapes decoded (see the
 * escaped branch below). Mirrors the quoting rule `maskSql` applies, for a literal whose
 * start is already known to be one. Returns null when it never closes.
 *
 * @returns {{text:string, end:number}|null} `end` is the offset just past the closing quote
 */
function readStringLiteral(src, k) {
  const escaped = /[Ee]/.test(src[k - 1] ?? "") && !/[A-Za-z0-9_$]/.test(src[k - 2] ?? "");
  let text = "";
  let j = k + 1;
  while (j < src.length) {
    if (escaped && src[j] === "\\") {
      // Decode the way PostgreSQL reads an `E` string, so a `\n` before a keyword
      // does not glue the two into one word. `\n \r \t \b \f` become ONE SPACE (a
      // real newline would shift the line mapping); `\'` and `\\` become the
      // character; any other `\c` becomes `c`. Octal, `\xHH` and `\uXXXX` are not
      // decoded (header limitation 11). A backslash at the very end stays as is.
      const c = src[j + 1];
      if (c === undefined) {
        text += "\\";
        j += 1;
        continue;
      }
      text += /[nrtbf]/.test(c) ? " " : c;
      j += 2;
      continue;
    }
    if (src[j] === "'") {
      if (src[j + 1] === "'") {
        text += "'";
        j += 2;
        continue;
      }
      return { text, end: j + 1 };
    }
    text += src[j];
    j++;
  }
  return null;
}

/**
 * True when the `set_config(` call whose argument list starts at `argStart`
 * (the offset just past the `(`) can set `role`: its first argument is NOT
 * exactly one plain string literal whose content is something other than `role`.
 * A `'role'` literal, a variable, an `E'...'` literal and a concatenation all
 * count, because a static scan cannot tell they are not `'role'`.
 */
function setConfigTargetsRole(src, argStart) {
  let p = argStart;
  while (p < src.length && /\s/.test(src[p])) p++;
  if (src[p] !== "'") return true;
  const lit = readStringLiteral(src, p);
  if (lit === null) return true;
  let q = lit.end;
  while (q < src.length && /\s/.test(src[q])) q++;
  if (src[q] !== ",") return true;
  return lit.text.toLowerCase() === "role";
}

/**
 * The plain string literals inside one `EXECUTE` statement `[a, e)`, quotes
 * dropped and `''` collapsed, read from the ORIGINAL source. A literal starts at
 * a `'` that the masked copy blanked; comments are skipped first because
 * `maskSql` blanks them the same way and a `-- SET ROLE ...` line inside a
 * multi-line `EXECUTE` is not SQL text.
 *
 * @returns {Array<{text:string, at:number}>} `at` is the offset of the opening quote
 */
function executeLiterals(src, m, a, e) {
  const lits = [];
  let k = a;
  while (k < e) {
    if (src[k] === "-" && src[k + 1] === "-" && m[k] === " ") {
      const nl = src.indexOf("\n", k);
      k = nl === -1 ? e : nl;
      continue;
    }
    if (src[k] === "/" && src[k + 1] === "*" && m[k] === " ") {
      const close = src.indexOf("*/", k + 2);
      k = close === -1 ? e : close + 2;
      continue;
    }
    if (src[k] === "'" && m[k] === " ") {
      const lit = readStringLiteral(src, k);
      if (lit === null) break;
      lits.push({ text: lit.text, at: k });
      k = lit.end;
      continue;
    }
    k++;
  }
  return lits;
}

/**
 * Anchored forms of the switch shapes, for one `;`-segment of a literal. Unlike
 * `SWITCH_RE` it also accepts a segment that ENDS at the keyword (`SET LOCAL ROLE`
 * with nothing after it): a literal that stops at ROLE is incomplete SQL, so the
 * target is concatenated on after it (`'SET ROLE ' || quote_ident(r)`,
 * `concat('SET ROLE ', r)`), and that is the idiomatic dynamic switch.
 */
const SWITCH_SEGMENT_RE =
  /^SET\s+(?:(?:SESSION|LOCAL)\s+)?"?role"?(?:\s*(?:=|\bTO\b)|\s+(?!NONE\b)\S|\s*$)/i;
const SET_CONFIG_ROLE_SEGMENT_RE =
  /^(?:SELECT\s+)?(?:pg_catalog\s*\.\s*)?set_config\s*\(\s*'role'\s*,/i;

/** An ON-less GRANT whose grantee list names CURRENT_USER or CURRENT_ROLE. */
function isRoleGrantToCurrent(statement) {
  return (
    /^GRANT\b/i.test(statement) &&
    !/\bON\b/i.test(statement) &&
    /\bTO\b[\s\S]*?\b(?:CURRENT_USER|CURRENT_ROLE)\b/i.test(statement)
  );
}

/**
 * What one dynamic `EXECUTE` carries, judged per literal and over the literals
 * joined with a space (so `'SET ' || 'ROLE x'` is seen), per `;`-segment.
 * `statementBetween` is set when a segment AFTER a switching segment, in the same
 * text and before any scope end inside it, is not a privilege GRANT or REVOKE: the
 * literal runs it under the switched role, and the scope check that follows the
 * EXECUTE statement never sees it.
 *
 * @returns {{switches:boolean, statementBetween:boolean, roleGrant:boolean}}
 */
function executeCarries(literals) {
  const texts = literals.length > 1 ? [...literals, literals.join(" ")] : literals;
  let switches = false;
  let statementBetween = false;
  let roleGrant = false;
  for (const text of texts) {
    let open = false;
    for (const seg of text.split(";")) {
      const t = seg.trim();
      if (open && t !== "") {
        if (new RegExp(SCOPE_END_RE.source, "i").test(t)) open = false;
        else if (!isPrivilegeStatement(t)) statementBetween = true;
      }
      if (SWITCH_SEGMENT_RE.test(t) || SET_CONFIG_ROLE_SEGMENT_RE.test(t)) {
        switches = true;
        open = true;
      }
      if (isRoleGrantToCurrent(t)) roleGrant = true;
    }
  }
  return { switches, statementBetween, roleGrant };
}

// ---------------------------------------------------------------------------
// Classification.
// ---------------------------------------------------------------------------

const REASON_TAIL =
  "A backend crash inside a migration that auto-applies to production is an outage no reviewer was asked to catch. " +
  "Do the work as the migration owner without switching role or granting a role to the current user, or move the role-behaviour check to supabase/tests. " +
  "There is no opt-out marker: narrowing this rule is a founder ruling, never a comment in a migration";

const VIA_TEXT = {
  "statement-between":
    "a statement other than a privilege GRANT or REVOKE runs before the switch is closed",
  unclosed: "the switch is never closed by RESET ROLE or SET ROLE NONE in the rest of the file",
  "role-grant":
    "refused unconditionally: it has no ON clause, so it grants a role, and Phase 249 V3 crashed the backend on both images with nothing after it",
};

/**
 * Classify one migration's source. `nestedOnly` is for the text of one dynamic
 * EXECUTE literal: that text is one fragment of a statement whose scope the
 * caller already judges (an R1 `unclosed` on `'SET ROLE x'` would be wrong, the
 * reset is after the EXECUTE), so only what runs in a context of its own is read:
 * the interiors of dollar-quoted bodies and single-quoted bodies inside it.
 *
 * @returns {{refusals:Array<{rule:string,line:number,via:string,reason:string}>, inspected:{grants:number,executes:number,setConfigs:number}} | {error:string, line:number}}
 */
export function classifySource(src, nestedOnly = false) {
  const masked = maskSql(src);
  if (masked.error) return { error: masked.error, line: masked.line };
  const dq = dollarBodyRanges(src);
  if (dq.error) return { error: dq.error, line: dq.line };
  const m = masked.code;
  const lineOf = lineIndexer(src);
  const bodyStarts = dq.ranges.map((r) => r[0]).sort((a, b) => a - b);
  const inScope = (idx) => !nestedOnly || dq.ranges.some(([s, e]) => idx >= s && idx < e);

  const refusals = [];
  const seen = new Set();
  const inspected = { grants: 0, executes: 0, setConfigs: 0 };

  /** One refusal at a known line, de-duplicated per (rule, line). */
  const push = (rule, line, via, reason) => {
    const key = `${rule}|${line}`;
    if (seen.has(key)) return;
    seen.add(key);
    refusals.push({ rule, line, via, reason });
  };
  const record = (rule, idx, via, what) =>
    push(rule, lineOf(idx), via, `${what} (${VIA_TEXT[via] ?? via}). ${REASON_TAIL}`);

  // R1. A role switch in code, unless its statement is a column assignment.
  for (const sw of m.matchAll(SWITCH_RE)) {
    if (!inScope(sw.index)) continue;
    const first = statementFirstWord(m, sw.index, bodyStarts);
    if (first.word !== null && ASSIGN_STMT.has(first.word)) continue;
    const via = judgeScope(m, sw.index);
    if (via === null) continue;
    record("R1-set-role", sw.index, via, "a role switch can reach a function the switched role may be refused EXECUTE on");
  }

  // R2. `set_config(` is a role switch unless its first argument is exactly one
  // plain string literal that is not `role`. The literal's text is read from the
  // ORIGINAL source: the masked copy blanks it, quotes included, at the same
  // offsets.
  for (const sc of m.matchAll(SET_CONFIG_RE)) {
    if (!inScope(sc.index)) continue;
    inspected.setConfigs++;
    if (!setConfigTargetsRole(src, sc.index + sc[0].length)) continue;
    const via = judgeScope(m, sc.index);
    if (via === null) continue;
    record(
      "R2-set-config-role",
      sc.index,
      via,
      "a set_config call can switch role, and a role switch can reach a function the switched role may be refused EXECUTE on",
    );
  }

  // R3 and R4 (in a literal). Every EXECUTE not followed by ON, FUNCTION,
  // PROCEDURE or ROUTINE is dynamic: that leaves `GRANT/REVOKE EXECUTE ON ...`
  // and a trigger's `EXECUTE FUNCTION` alone. Its literal text is read from the
  // original source. A role grant inside it is R4, unconditionally.
  for (const ex of m.matchAll(EXECUTE_RE)) {
    if (!inScope(ex.index)) continue;
    inspected.executes++;
    const semi = m.indexOf(";", ex.index);
    const e = semi === -1 ? m.length : semi;
    const lits = executeLiterals(src, m, ex.index, e);
    const carries = executeCarries(lits.map((l) => l.text));
    if (carries.roleGrant) {
      record(
        "R4-grant-role-to-current-user",
        ex.index,
        "role-grant",
        "a dynamic EXECUTE grants a role to the current user",
      );
    }
    // A body nested in a literal (`EXECUTE 'DO ''BEGIN SET ROLE x; ...'''`) is its
    // own context, so each literal's text is read for bodies on its own. A
    // fragment that does not lex (`'... VALUES (''' || v || ''')'`) is skipped:
    // it is half a statement, not a body.
    for (const lit of lits) {
      const sub = classifySource(lit.text, true);
      if (sub.error) continue;
      const base = lineOf(lit.at) - 1;
      inspected.grants += sub.inspected.grants;
      inspected.executes += sub.inspected.executes;
      inspected.setConfigs += sub.inspected.setConfigs;
      for (const r of sub.refusals) push(r.rule, base + r.line, r.via, r.reason);
    }
    if (!carries.switches) continue;
    const via = carries.statementBetween ? "statement-between" : judgeScope(m, ex.index);
    if (via === null) continue;
    record(
      "R3-execute-role-switch",
      ex.index,
      via,
      "a dynamic EXECUTE switches role, and a role switch can reach a function the switched role may be refused EXECUTE on",
    );
  }

  // R4. A GRANT statement with no ON clause whose grantee is the current user.
  // Statement-initial only: `WITH GRANT OPTION` and `ALTER DEFAULT PRIVILEGES
  // ... GRANT` have a word before the keyword inside their statement.
  for (const g of m.matchAll(GRANT_RE)) {
    if (!inScope(g.index)) continue;
    if (statementFirstWord(m, g.index, bodyStarts).word !== null) continue;
    inspected.grants++;
    const semi = m.indexOf(";", g.index);
    if (!isRoleGrantToCurrent(m.slice(g.index, semi === -1 ? m.length : semi))) continue;
    record(
      "R4-grant-role-to-current-user",
      g.index,
      "role-grant",
      "a role is granted to the current user",
    );
  }

  // A body written as a SINGLE-QUOTED literal (`DO '...'`, `DO LANGUAGE x '...'`,
  // `CREATE FUNCTION ... AS '...'`) is blanked by the lexer, so none of the scans
  // above see it. Its text (decoded, for an `E` body) is classified on its own with the same rules
  // and its lines are mapped back to the literal's start. A body is its own
  // execution context, so the scope check does not cross its edge.
  for (const kw of m.matchAll(QUOTED_BODY_RE)) {
    let p = kw.index + kw[0].length;
    const skipWs = () => {
      while (p < src.length && /\s/.test(src[p])) p++;
    };
    skipWs();
    // DO's options come in either order: when no quote follows DO, one
    // `LANGUAGE <name>` may stand between it and the body.
    if (src[p] !== "'" && /^DO$/i.test(kw[0])) {
      const lang = DO_LANGUAGE_RE.exec(src.slice(p));
      if (lang) {
        p += lang[0].length;
        skipWs();
      }
    }
    // An `E` or `U&` prefix sits before the body quote. `E` strings go through the
    // escape-aware reader; a `U&` body is read as an ordinary literal.
    if (/^[Ee]'/.test(src.slice(p, p + 2))) p += 1;
    else if (/^[Uu]&'/.test(src.slice(p, p + 3))) p += 2;
    if (src[p] !== "'" || m[p] !== " ") continue;
    const lit = readStringLiteral(src, p);
    if (lit === null) continue;
    const sub = classifySource(lit.text);
    const base = lineOf(p) - 1;
    if (sub.error) return { error: sub.error, line: base + sub.line };
    inspected.grants += sub.inspected.grants;
    inspected.executes += sub.inspected.executes;
    inspected.setConfigs += sub.inspected.setConfigs;
    for (const r of sub.refusals) push(r.rule, base + r.line, r.via, r.reason);
  }

  return { refusals, inspected };
}

// ---------------------------------------------------------------------------
// Output. One refusal path, and a census line on every scan that reads a corpus.
// ---------------------------------------------------------------------------

function makeIo() {
  return { out: [], err: [] };
}

function refuse(io, { file, line, rule, reason }) {
  const where = [file, line != null ? String(line) : null].filter(Boolean).join(":");
  const what = rule ? ` [${rule}]` : "";
  io.err.push(`lint-migration-role-switch: REFUSED ${where}${what}: ${reason}`);
}

export const CENSUS_RE =
  /^lint-migration-role-switch: corpus [0-9]+ migration\(s\), [0-9]+ GRANT statement\(s\), [0-9]+ dynamic EXECUTE\(s\), [0-9]+ set_config call\(s\) inspected; [0-9]+ refusal\(s\)\.$/;

export const SELF_TEST_OK_RE =
  /^lint-migration-role-switch self-test OK \([0-9]+ refusals?, red\+green each\.\)$/;

// ---------------------------------------------------------------------------
// Mode: corpus scan (default).
// ---------------------------------------------------------------------------

export function scanCorpus(io, migrationsDir) {
  if (!existsSync(migrationsDir)) {
    refuse(io, { file: relPrintable(migrationsDir), reason: "migrations directory not found" });
    return 1;
  }
  const corpus = readdirSync(migrationsDir)
    .filter((f) => f.endsWith(".sql"))
    .sort();
  if (corpus.length === 0) {
    refuse(io, {
      file: relPrintable(migrationsDir),
      reason:
        "the corpus is EMPTY. An empty corpus refuses nothing BY CONSTRUCTION, so a wrong --migrations path reads exactly like a repository with no role switch. That is the defect this gate exists to name, not a clean run",
    });
    return 1;
  }

  let bad = 0;
  let refusals = 0;
  const totals = { grants: 0, executes: 0, setConfigs: 0 };
  for (const file of corpus) {
    const result = classifySource(readFileSync(join(migrationsDir, file), "utf8"));
    if (result.error) {
      refuse(io, {
        file,
        line: result.line,
        reason: `the file could not be lexed (${result.error}) - an unlexable migration is an unscanned migration, and "could not measure" is never a pass`,
      });
      bad = 1;
      continue;
    }
    totals.grants += result.inspected.grants;
    totals.executes += result.inspected.executes;
    totals.setConfigs += result.inspected.setConfigs;
    for (const r of result.refusals) {
      refusals++;
      refuse(io, { file, line: r.line, rule: r.rule, reason: r.reason });
      bad = 1;
    }
  }

  io.out.push(
    `lint-migration-role-switch: corpus ${corpus.length} migration(s), ${totals.grants} GRANT statement(s), ${totals.executes} dynamic EXECUTE(s), ${totals.setConfigs} set_config call(s) inspected; ${refusals} refusal(s).`,
  );
  return bad;
}

// ---------------------------------------------------------------------------
// Mode: --self-test. Every refusal fires on its red fixture and stays silent on
// its green twin, and the empty-corpus refusal is exercised on a real scan.
// ---------------------------------------------------------------------------

function selfTest(io) {
  let bad = 0;
  const fail = (msg) => {
    io.err.push(`SELF-TEST FAIL: ${msg}`);
    bad = 1;
  };

  if (REFUSALS.length < REFUSALS_FLOOR) {
    fail(
      `REFUSALS_FLOOR regression: the table declares ${REFUSALS.length} refusal(s), below the pinned floor of ${REFUSALS_FLOOR}. A refusal was deleted - restore it. Lowering the floor retires the control the deletion just removed.`,
    );
  }

  const redRules = new Set();
  const greenRules = new Set();
  for (const leg of SELF_TEST_LEGS) {
    const path = join(REPO_ROOT, FIXTURE_DIR, leg.fixture);
    if (!existsSync(path)) {
      fail(`${leg.fixture} is missing - a leg whose fixture is absent proves nothing.`);
      continue;
    }
    const result = classifySource(readFileSync(path, "utf8"));
    if (result.error) {
      fail(`${leg.fixture} could not be lexed (${result.error}).`);
      continue;
    }
    if (leg.colour === "red") {
      redRules.add(leg.rule);
      const matching = result.refusals.filter((r) => r.rule === leg.rule);
      if (matching.length === 0) {
        fail(
          `${leg.fixture} was NOT refused under ${leg.rule} - the refusal did not fire. Refusals seen: ${
            result.refusals.map((r) => r.rule).join(", ") || "none"
          }`,
        );
        continue;
      }
      if (leg.via && !matching.some((r) => r.via === leg.via)) {
        fail(
          `${leg.fixture} was refused under ${leg.rule} via ${matching
            .map((r) => r.via)
            .join(", ")} rather than "${leg.via}" - a leg that fires for the WRONG reason is not evidence.`,
        );
      }
      if (leg.count !== undefined && matching.length !== leg.count) {
        fail(
          `${leg.fixture} was refused ${matching.length} time(s) under ${leg.rule}, expected ${leg.count} - a shape in it is no longer seen.`,
        );
      }
    } else {
      if (leg.rule) greenRules.add(leg.rule);
      if (result.refusals.length > 0) {
        fail(
          `${leg.fixture} was REFUSED (${result.refusals
            .map((r) => `${r.rule} at line ${r.line}`)
            .join(", ")}) - the refusal fires on a shape it must accept.`,
        );
      }
    }
  }

  for (const r of REFUSALS) {
    if (!redRules.has(r.id)) fail(`${r.id} has no red fixture - it is not proven able to fire.`);
    if (!greenRules.has(r.id))
      fail(`${r.id} has no green fixture - it is not proven to discriminate.`);
  }

  // The empty-corpus refusal, exercised rather than asserted. A scan that
  // reports "0 refusals" over a directory it never read is the failure mode
  // this leg exists to make impossible.
  const emptyIo = makeIo();
  const emptyDir = join(REPO_ROOT, FIXTURE_DIR, "no-such-corpus");
  if (scanCorpus(emptyIo, emptyDir) === 0) {
    fail("a scan over a non-existent corpus exited 0 - an unreadable corpus is not a clean one.");
  }

  if (bad === 0) {
    io.out.push(
      `lint-migration-role-switch self-test OK (${REFUSALS.length} refusals, red+green each.)`,
      `  legs: ${SELF_TEST_LEGS.filter((l) => l.colour === "red").length} red, ${
        SELF_TEST_LEGS.filter((l) => l.colour === "green").length
      } green; floor ${REFUSALS_FLOOR}.`,
    );
  }
  return bad;
}

// ---------------------------------------------------------------------------
// CLI.
// ---------------------------------------------------------------------------

export function runCli(argv) {
  const io = makeIo();
  let migrations = DEFAULT_MIGRATIONS;
  let self = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--migrations") migrations = argv[++i] ?? "";
    else if (a === "--self-test") self = true;
    else {
      io.err.push(`lint-migration-role-switch: unknown argument "${a}". See the header for usage.`);
      return { code: 1, io };
    }
  }
  if (self) return { code: selfTest(io), io };
  if (!migrations) {
    io.err.push("lint-migration-role-switch: --migrations needs a value.");
    return { code: 1, io };
  }
  return { code: scanCorpus(io, migrations), io };
}

function main(argv) {
  const { code, io } = runCli(argv);
  if (io.out.length) process.stdout.write(`${io.out.join("\n")}\n`);
  if (io.err.length) process.stderr.write(`${io.err.join("\n")}\n`);
  return code;
}

// The three-way entry decision, and the reason it is three-way rather than two,
// is the one the sibling extractor's tail records from a MEASURED incident: a
// module invoked as a program that cannot recognise itself falls off the end and
// exits 0 having emitted NOTHING, and a step asserting only an exit code is
// satisfied by that. `realpathSync` on both sides closes the macOS
// /var -> /private/var spelling; exit 2 - distinct from the refusal's exit 1 -
// keeps a harness fault from ever reading as a clean corpus.
const samePath = (a, b) => {
  try {
    return realpathSync(a) === realpathSync(b);
  } catch {
    return false;
  }
};
const ENTRY = process.argv[1];
if (ENTRY !== undefined) {
  const selfPath = fileURLToPath(import.meta.url);
  if (resolve(ENTRY) === resolve(selfPath) || samePath(ENTRY, selfPath)) {
    process.exitCode = main(process.argv.slice(2));
  } else if (basename(resolve(ENTRY)) === basename(selfPath)) {
    process.stderr.write(
      [
        "lint-migration-role-switch: REFUSING TO EXIT SILENTLY. This module was invoked as a program " +
          `("${basename(selfPath)}" is the entry point's own basename) but the entry point does not resolve to this file, ` +
          "so the CLI never ran and NOTHING was scanned.",
        `  entry (process.argv[1]): ${relPrintable(ENTRY)}`,
        `  this module:             ${relPrintable(selfPath)}`,
        "  Exit 0 here would be a gate reporting a clean corpus it never opened.",
      ].join("\n") + "\n",
    );
    process.exit(2);
  }
}
