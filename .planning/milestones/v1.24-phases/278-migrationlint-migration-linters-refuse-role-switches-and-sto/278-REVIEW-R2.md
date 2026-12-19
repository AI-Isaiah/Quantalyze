---
phase: 278-migrationlint-migration-linters-refuse-role-switches-and-sto
round: 2
reviewed: 2026-12-07T22:55:00Z
depth: standard
files_reviewed: 9
files_reviewed_list:
  - scripts/lint-migration-role-switch.mjs
  - scripts/lint-migration-role-switch-fixtures/r1-privilege-statements-only.green.sql
  - scripts/lint-migration-role-switch-fixtures/r1-single-quoted-body.red.sql
  - scripts/lint-migration-role-switch-fixtures/r3-execute-role-switch.green.sql
  - scripts/lint-migration-role-switch-fixtures/r3-execute-role-switch.red.sql
  - scripts/lint-migration-role-switch-fixtures/r3-execute-statement-between.red.sql
  - scripts/lint-migration-role-switch-fixtures/r4-grant-role-to-current-user.red.sql
  - src/__tests__/lint-migration-role-switch.test.ts
  - src/__tests__/lint-migration-data-dependence.test.ts
findings:
  critical: 0
  warning: 1
  info: 4
  total: 5
  necessity: 0
status: issues_found
---

# Phase 278: Code Review Report, round 2

**Reviewed:** 2026-12-07T22:55:00Z
**Depth:** standard
**Files Reviewed:** 9
**Status:** issues_found

## Summary

Scope: `git diff b3abf9b42..HEAD -- . ':!.planning'`, which covers the four fix commits `a8f18fff9`, `c5989ae76`, `22d489248` and `bf0e60f58`. I also re-read the whole current `scripts/lint-migration-role-switch.mjs`. I probed `classifySource` from a scratch script with about 70 adversarial sources. I ran the same probes against the pre-fix module (`b3abf9b42`, extracted with its imports re-pointed) to separate regressions from pre-existing behaviour. No database, Docker, supabase CLI or network was used, and nothing was written under `supabase/migrations/`.

Measured at HEAD `1e0437fba`:
- `node scripts/lint-migration-role-switch.mjs --self-test` exits 0: 4 refusals, 9 red and 5 green legs, floor 4.
- The corpus scan exits 0 with the census unchanged from round 1: 358 migrations, 212 GRANT statements, 21 dynamic EXECUTEs, 12 set_config calls, **0 refusals**. There are no false positives on the real corpus.
- vitest passes on `lint-migration-role-switch.test.ts` and `lint-migration-data-dependence.test.ts`, 36/36.
- **Every new or raised leg fails on the pre-fix code**, so none of them is an arm that cannot fail (refusals under the leg's rule, pre-fix then post-fix):

| leg | pre-fix | post-fix |
|---|---|---|
| `r3-execute-role-switch.red.sql` | 8 | 10 |
| `r3-execute-statement-between.red.sql` | 0 | 3 |
| `r1-single-quoted-body.red.sql` | 0 | 3 |
| `r4-grant-role-to-current-user.red.sql` | 4 | 5 |

The two touched green fixtures stay at 0 refusals both before and after.

Verdict per round-1 finding:
- **CR-01: CLOSED.** These shapes are all refused now, and all but `'SET ROLE TO ' ||` and `'SET role = ' ||` were accepted before the fix:
  - `'SET LOCAL ROLE ' || quote_ident(r)`, the same with a newline before `||`, `'SET ROLE'||' '||r` and a tab before the target;
  - `concat('SET ROLE ', r)` and `concat_ws(' ', 'SET', 'ROLE', r)`;
  - `E'SET ROLE ' || r`, `'SET SESSION ROLE ' || r`, `'SET ROLE TO ' || r` and `'SET role = ' || …`.

  The twin `'SET LOCAL ROLE ' || quote_ident(r); RESET ROLE;` is still accepted.
- **WR-01: CLOSED for its finding.** These are refused as `statement-between`:
  - the round-1 probe;
  - a set_config switch followed by a call in one literal;
  - a switch and a call split across two concatenated literals;
  - a variable target followed by `'; SELECT f()'`;
  - an ON-less role REVOKE inside the literal.

  A privilege-only literal before the reset is still accepted. A residual gap is recorded as IN-R2-01 (LOW).
- **WR-02: CLOSED.** Both `soft` predicates now carry `/^\s*(- )?(if|continue-on-error):/`. Each calibration inserts the key under a `run:` line that exists in `ci.yml` (the scan lines of the role-switch and data-dependence steps), and both calibrations bite. A residual blind spot is recorded as IN-R2-03 (LOW).
- **SFH-M1: PARTLY CLOSED.** `DO '…'`, `DO LANGUAGE plpgsql '…'`, lowercase `do`, `CREATE FUNCTION … AS '…'` (also with the body on the next line), `CREATE PROCEDURE … AS '…'`, R2 and R4 inside such bodies, and a `$q$` EXECUTE inside one are all refused. Line mapping is correct on two multi-line probes, one of them with a doubled-quote literal spanning a newline before the switch. Single-quoted bodies holding `$1`, `$libdir` and `a$b` lex cleanly. Non-body literals after `AS`/`DO` (`crosstab(…) AS ct`, `CAST('…' AS text)`, `SELECT '…' AS label`, `ON CONFLICT DO NOTHING`, `COMMENT … IS '…'`) are not misread as bodies. **The body is missed when the LANGUAGE clause comes after it** (WR-R2-01).

Necessity rubric: applied as in round 1. No necessity findings.

## Narrative Findings (AI reviewer)

## Warnings

### WR-R2-01 (MEDIUM): `DO '<body>' LANGUAGE plpgsql` is not scanned, because `QUOTED_BODY_RE` matches across the blanked body

**File:** `scripts/lint-migration-role-switch.mjs`, symbol `QUOTED_BODY_RE` and the quoted-body loop at the end of `classifySource`. Header limitation 11 and the R1 paragraph.
**Issue:** The quoted-body loop runs `QUOTED_BODY_RE`, `DO(?:\s+LANGUAGE\s+<ident>)?\b|AS\b`, over the MASKED copy. In that copy `maskSql` has turned the body literal into spaces. For `DO 'BEGIN … END' LANGUAGE plpgsql;` the optional `\s+LANGUAGE\s+plpgsql` group matches across the blanked body, because those spaces satisfy `\s+`. `p` then lands after `plpgsql`, on `;`, which is not a quote, so the body is skipped. `matchAll` never retries the shorter bare-`DO` alternative, because the longer match already succeeded. Probe results at HEAD:

```
DO 'BEGIN SET ROLE x; PERFORM f(); END' LANGUAGE plpgsql;                  -> []
DO\n'BEGIN\n  SET ROLE x;\n  PERFORM f();\nEND'\nLANGUAGE plpgsql;        -> []
DO LANGUAGE plpgsql 'BEGIN SET ROLE x; PERFORM f(); END';                  -> R1 unclosed (control)
```

By my reading of PostgreSQL's grammar, the DO options may appear in either order (`DoStmt: DO dostmt_opt_list`, where each item is an Sconst or `LANGUAGE NonReservedWord_or_Sconst`), so `DO '…' LANGUAGE plpgsql` is valid SQL. That is grammar-based and was **not measured on a database here**. The consequence is the same V1 crash path that SFH-M1 exists to close.

The header is now untrue for this shape. Limitation 11 says "A single-quoted body is found by the keyword directly before its opening quote (`DO`, …)", and here `DO` IS directly before the opening quote. Two neighbours are missed by the same code path and are not named in limitation 11 either: `DO LANGUAGE "plpgsql" '…'` and `DO LANGUAGE 'plpgsql' '…'` (both probe `[]`). They fail because the language name is not a bare identifier.
**Fix:** Match only the bare keyword. Skip whitespace, and only when no quote follows `DO`, skip one optional `LANGUAGE <name>` (an identifier, a `"quoted"` identifier, or a masked literal) before re-testing for the quote:

```js
const QUOTED_BODY_RE = /(?<![A-Za-z0-9_$.])(?:DO|AS)\b/gi;
// in the loop:
let p = kw.index + kw[0].length;
const skipWs = () => { while (p < src.length && /\s/.test(src[p])) p++; };
skipWs();
if (src[p] !== "'" && /^DO$/i.test(kw[0])) {
  const lang = /^LANGUAGE\s+(?:[A-Za-z_][A-Za-z0-9_]*|"[^"]*"|'(?:[^']|'')*')/i.exec(src.slice(p));
  if (lang) { p += lang[0].length; skipWs(); }
}
if (src[p] !== "'" || m[p] !== " ") continue;
```

Add `DO 'BEGIN SET ROLE fixture_role; PERFORM public.fixture_fn(); END' LANGUAGE plpgsql;` to `r1-single-quoted-body.red.sql` and raise that leg's `count` from 3 to 4. The current code yields 3, which is the RED for this fix. If the quoted-name forms stay out of scope, name them in limitation 11 instead.

## Info

These are LOW. Per the 2026-11-14 TODOS rule they are recorded here only and are not booked in `TODOS.md`.

### IN-R2-01 (LOW): the scope-end test inside an EXECUTE literal is unanchored, so a reset phrase inside the between-statement hides it

**File:** `scripts/lint-migration-role-switch.mjs`, `executeCarries`
**Issue:** `new RegExp(SCOPE_END_RE.source, "i").test(t)` matches anywhere in the segment, and the literal text is not masked. A between-statement that merely contains `RESET ROLE`, in a nested literal or a comment, closes the scope and is itself never judged:
- `EXECUTE 'SET ROLE x; SELECT public.f(''RESET ROLE'')'; RESET ROLE;` returns `[]`;
- `EXECUTE 'SET ROLE x; SELECT public.f() /* RESET ROLE */'; RESET ROLE;` returns `[]`.

Both shapes are contrived, at the round-1 IN-03 level.
**Fix:** Anchor the test to the segment start, for example `/^(?:RESET\s+ROLE|SET\s+(?:(?:SESSION|LOCAL)\s+)?"?ROLE"?\s+NONE)\b/i`.

### IN-R2-02 (LOW): CR-01's end-of-literal branch widens an existing dynamic-UPDATE false positive

**File:** `scripts/lint-migration-role-switch.mjs`, `SWITCH_SEGMENT_RE`
**Issue:** The per-literal check has no column-assignment exemption. These were accepted pre-fix and are refused now:
- `EXECUTE 'UPDATE ' || t || ' SET role ' || '= $1'`;
- `EXECUTE 'UPDATE ' || t || ' SET role' || ' = ''a'''`.

The realistic sibling, `EXECUTE 'UPDATE ' || quote_ident(t) || ' SET role = $1 WHERE id = $2' USING …`, was already refused before this round. It is pre-existing, not a regression. The `format('UPDATE %I SET role = $1', t)` spelling is accepted, which is the workaround. The `'SET ROLE ' || 'NONE'` over-refusal the fixer noted is the same mechanism. The corpus is unaffected (0 refusals).
**Fix:** None required. If it ever bites, skip the per-literal switch test for a literal that is not the first literal of the EXECUTE, and rely on the joined text.

### IN-R2-03 (LOW): the softening region starts at the first step's `name:` line

**File:** `src/__tests__/lint-migration-role-switch.test.ts`, "carries no softening token inside the new steps". The sibling in `lint-migration-data-dependence.test.ts` uses the same `regionOf` start.
**Issue:** The region is `lines.slice(first, …)`, where `first` is the line holding the self-test step's name. A step written as `- if: false` followed by an indented `name: Role-switch gate self-test …` puts the `if:` line above the region, so the predicate's `(- )?` prefix never sees it for the FIRST step. The effect is limited: the self-test step would be skipped, while the scan and census steps stay inside the region and stay pinned.
**Fix:** Start the region at the nearest preceding line that matches `/^\s*- /`.

### IN-R2-04 (Info): the R3 green leg's `why` was not updated

**File:** `scripts/lint-migration-role-switch.mjs`, `SELF_TEST_LEGS` entry for `r3-execute-role-switch.green.sql`
**Issue:** The fixture now also carries a switch whose own literal holds a privilege REVOKE before the reset. The fixture header says so, but the leg's `why` does not.
**Fix:** Append that shape to the `why` text.

---

_Reviewed: 2026-12-07T22:55:00Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: standard_

## Silent-failure-hunter round 2

### SFH-R2-M1 (MEDIUM): three body spellings still scan clean (exit 0, 0 refusals)

`scripts/lint-migration-role-switch.mjs`, `QUOTED_BODY_RE` loop in `classifySource` and `SWITCH_SEGMENT_RE` in `executeCarries`:
1. `DO LANGUAGE "plpgsql" 'BEGIN SET ROLE x; PERFORM f(); END';` (quoted language name; overlaps WR-R2-01).
2. `... AS U&'begin set role x; perform g(); end';` (a `U&` prefix; limitation 11 names only `E'...'` and a comment before the quote).
3. `DO $$ BEGIN EXECUTE 'DO ''BEGIN SET ROLE x; PERFORM f(); END'''; END $$;` (a DO body nested inside an EXECUTE literal; `SWITCH_SEGMENT_RE` is anchored at `^SET` and the literal is not re-classified).
Minimal fix: accept a quoted or literal language name; accept an optional `U&`/`E` prefix before the body quote (`E` strings via the escape-aware reader); classify each EXECUTE literal's text with `classifySource` and merge its refusals. Anything left out goes into limitation 11 by name.

LOW (recorded only): an unanchored `SCOPE_END_RE` test per EXECUTE segment (same as IN-R2-01); the softening scan region starts at the self-test step, so a job-level key above it is outside the region.

## Fix round 2

Fixer: gsd-code-fixer. Scope: WR-R2-01 and SFH-R2-M1 (MEDIUM). No LOW or Info item was touched (IN-R2-01 to IN-R2-04 stay recorded here only). Each fix was shown RED against the code before it (shapes added to the red fixture and the leg count raised first), then GREEN. Nothing was neutered, so no byte backup was needed. `REFUSALS_FLOOR` is unchanged at 4 because no rule was added.

| Finding | Fix commit | RED (pre-fix) | GREEN (post-fix) |
|---|---|---|---|
| WR-R2-01 | `fb183288d` | Four DO shapes added to `r1-single-quoted-body.red.sql` (body before `LANGUAGE plpgsql` on one line and over several lines, `LANGUAGE "plpgsql"`, `LANGUAGE 'plpgsql'`) and the leg count raised 3 to 7: `SELF-TEST FAIL: r1-single-quoted-body.red.sql was refused 3 time(s) under R1-set-role, expected 7` | `QUOTED_BODY_RE` matches the bare `DO` or `AS`; only when no quote follows `DO` does one optional `LANGUAGE <word / "quoted" / 'literal'>` get skipped before the quote is tested again; self-test OK |
| SFH-R2-M1 | `98f509ba9` | A `U&'...'` body, an `E'...'` body and two DO bodies nested in an EXECUTE literal (doubled quotes, and a dollar-quote) added to the same fixture, count raised 7 to 11: `... was refused 7 time(s) under R1-set-role, expected 11` | An optional `E` / `U&` prefix is accepted before the body quote; each EXECUTE literal's text is classified with `classifySource(text, true)` and its refusals merged; self-test OK (9 red, 5 green legs, floor 4) |

SFH-R2-M1 (c) detail. The literal's text is a fragment of a statement whose scope the EXECUTE's own R3 check already judges, so classifying it whole would be wrong: `EXECUTE 'SET ROLE x'` followed by `RESET ROLE` would read as an R1 `unclosed` on the literal. The new `nestedOnly` argument therefore reads only what runs in a context of its own: single-quoted bodies in the literal, and the interiors of dollar-quoted bodies in it. That is also what avoids double-counting a switch R3 already refused on the same literal. A literal that does not lex alone (`'... VALUES (''' || v || ''')'`) is skipped instead of failing the file. A green twin in `r3-execute-role-switch.green.sql` (a nested `DO ''BEGIN NULL; END''` and a nested body whose switch is closed by privilege statements only) stays at 0 refusals.

Gates after the last fix:
- `node scripts/lint-migration-role-switch.mjs --self-test`: exit 0, 4 refusals, 9 red and 5 green legs, floor 4.
- `node scripts/lint-migration-role-switch.mjs`: exit 0, 358 migrations, 212 GRANT statements, 21 dynamic EXECUTEs, 12 set_config calls, 0 refusals (census unchanged).
- vitest `lint-migration-role-switch.test.ts` and `lint-migration-data-dependence.test.ts`: 36/36.
- vitest `test-restore-workflow-wiring.test.ts --testTimeout 60000`: 151/151.
- `npm run typecheck`: clean.

Header limitation 11 and the R1 paragraph are updated to match. Named as still NOT read: a body whose quote follows a comment, a `U&` escape (`\XXXX`) inside a `U&` body (not decoded), a nested body split over concatenated literals, and a nested body in a literal fragment that does not lex on its own.
