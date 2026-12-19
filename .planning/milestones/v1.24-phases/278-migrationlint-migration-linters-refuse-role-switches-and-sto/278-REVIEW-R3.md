---
phase: 278-migrationlint-migration-linters-refuse-role-switches-and-sto
round: 3
reviewed: 2026-12-07T23:25:00Z
depth: standard
files_reviewed: 3
files_reviewed_list:
  - scripts/lint-migration-role-switch.mjs
  - scripts/lint-migration-role-switch-fixtures/r1-single-quoted-body.red.sql
  - scripts/lint-migration-role-switch-fixtures/r3-execute-role-switch.green.sql
findings:
  critical: 0
  warning: 1
  info: 3
  total: 4
  necessity: 0
status: issues_found
---

# Phase 278: Code Review Report, round 3

**Reviewed:** 2026-12-07T23:25:00Z
**Depth:** standard
**Files Reviewed:** 3
**Status:** issues_found

## Summary

Scope: `git diff 0ee948f99..HEAD -- . ':!.planning'`. That is the two round-2 fix commits, `fb183288d` (WR-R2-01) and `98f509ba9` (SFH-R2-M1). I re-read the whole current `scripts/lint-migration-role-switch.mjs`. I probed `classifySource` from a private scratch script with about 75 adversarial sources. Each probe ran against HEAD and against the pre-fix module (`0ee948f99`, imports re-pointed to the unchanged lexers), so a regression can be told apart from pre-existing behaviour. I also ran an instrumented copy over the real corpus and the fixtures to count nested literals and swallowed lex errors. No database, Docker, supabase CLI or network was used. Nothing was written under `supabase/migrations/`. Whether the `DO '…' LANGUAGE x`, `U&'…'` and `E'…'` shapes are valid SQL is a grammar reading. It was **not measured on a database**.

Measured at HEAD `79b8877c4`:
- `node scripts/lint-migration-role-switch.mjs --self-test` exits 0: 4 refusals, 9 red and 5 green legs, floor 4.
- The corpus scan exits 0: 358 migrations, 212 GRANT statements, 21 dynamic EXECUTEs, 12 set_config calls, **0 refusals**. The census is unchanged from round 2.
- vitest passes on `lint-migration-role-switch.test.ts` and `lint-migration-data-dependence.test.ts`, 36/36.
- Instrumented corpus run: 24 EXECUTE literals were classified by the new nested path, **0 were skipped** for failing to lex, and there were 0 errors and 0 refusals. Over the 14 fixtures, 26 nested literals were classified, 0 were skipped and 0 errors occurred. Every green fixture stays at 0 refusals.
- **Line mapping is correct** on every nested probe: a multi-line `''`-quoted body (switch on line 5), a multi-line `$q$` body inside a literal (line 7), a body in the SECOND literal of a concatenation (line 5), a real newline after `\n` escapes in an `E` body (line 2), and the 11 fixture refusals (lines 10, 14, 19, 23, 27, 32, 34, 38, 40, 46 and 52, each on its switch's line).

Verdict per round-2 finding:
- **WR-R2-01: CLOSED.** These were `[]` at `0ee948f99` and are now refused:
  - `DO '<body>' LANGUAGE plpgsql`, on one line, in lowercase, and over several lines;
  - `DO LANGUAGE "plpgsql" '…'`, `DO LANGUAGE 'plpgsql' '…'` and `DO LANGUAGE 'plp''gsql' '…'`.

  The green twin (a privilege-only body before `LANGUAGE plpgsql`) stays `[]`. `ON CONFLICT DO NOTHING` followed by a `'SET ROLE x'` literal stays `[]`, and so does `ON CONFLICT … DO UPDATE SET role`.
- **SFH-R2-M1: CLOSED for the quoted language name, `U&` and nested bodies; PARTLY CLOSED for `E` bodies (WR-R3-01).** These are all refused now:
  - a `U&'…'` / `u&'…'` body;
  - escape-free `E'…'` / `e'…'` bodies;
  - nested bodies in an EXECUTE literal: a `''`-quoted DO, a `$q$` DO, an `AS ''…''` function body, R2 and R4 inside a nested body, a nested body two levels deep, a `format()` template carrying a nested DO, a nested DO with `LANGUAGE` after its body, and a dynamically created SQL function whose `$b$` body switches.

  Still `[]`, and named in limitation 11: a nested body split across concatenated literals. **`E` bodies holding backslash escapes are not handled** (WR-R3-01).

Regression questions:
- **Real corpus:** 0 refusals and 0 lex errors (above).
- **Can the skip path hide a prior refusal? No.** `if (sub.error) continue;` only skips the per-literal nested loop. R3 and the in-literal R4 still come from `executeCarries`, which runs before that loop and unconditionally. The unlexable-fragment controls give the same result at pre and at HEAD:
  - `'SET ROLE x; INSERT … VALUES (''' || v || ''')'` with a reset after it gives R3 `statement-between`;
  - `'GRANT r TO CURRENT_USER; SELECT ''' || v` gives R4.

  Across all probes, **no source refused at `0ee948f99` is accepted at HEAD**. Every pre-to-HEAD difference adds a refusal, or adds a lex error on an `E` shape (WR-R3-01, IN-R3-03).
- **Double-counting:** one shape reports a single switch twice (IN-R3-01, LOW; the gate verdict is unaffected).
- **Header limitation 11:** false for `E` bodies (WR-R3-01). The rest of it matches the code.

Necessity rubric (`necessity-review.md`): read and applied. There are no necessity findings.

## Narrative Findings (AI reviewer)

## Warnings

### WR-R3-01 (MEDIUM): an `E'…'` body is classified with its backslash escapes NOT decoded, so `\n` before a keyword hides R1, R3 and R4, and the header says the text is unescaped

**File:** `scripts/lint-migration-role-switch.mjs`:
- `readStringLiteral`, lines 433-455 (the escaped branch at 438-441 keeps the `\x` pair verbatim);
- the quoted-body loop, lines 723-730;
- the header R1 paragraph, lines 26-28 ("has its unescaped text classified");
- header limitation 11, lines 133-137.

Also `scripts/lint-migration-role-switch-fixtures/r1-single-quoted-body.red.sql:36`.

**Issue:** Round 2 now accepts an `E` prefix and feeds the literal's text to `classifySource` as SQL. `readStringLiteral` only uses the escapes to find where the literal ends. It keeps `\n`, `\t`, `\r` and `\'` as two raw characters. In the re-lexed body, a literal backslash-`n` sits directly against the next keyword, and `n` is a word character. `\bSET` (`SWITCH_RE`), `(?<![A-Za-z0-9_$.])GRANT` (`GRANT_RE`) and the same lookbehind on `EXECUTE_RE` therefore all fail. Probe results at HEAD (all `[]` at `0ee948f99` too, because E bodies were not read at all then):

```
DO E'BEGIN\nSET ROLE x;\nPERFORM f();\nEND';                         -> []   (R1 missed)
DO E'BEGIN\tSET ROLE x;\tPERFORM f();\tEND';                         -> []
DO E'BEGIN\r\nSET ROLE x;\r\nPERFORM f();\r\nEND';                   -> []
DO E'BEGIN\nGRANT r TO CURRENT_USER;\nEND';                          -> []   (R4 missed: V3, both images)
DO E'BEGIN\nEXECUTE \'SET ROLE x\';\nPERFORM f();\nEND';            -> []   (R3 missed)
CREATE FUNCTION g() … AS E'begin\nset role x;\nperform f();\nend';  -> []
DO $$ BEGIN EXECUTE 'DO E''BEGIN\nSET ROLE x;\nPERFORM f();\nEND'''; END $$;  -> []
DO $$ BEGIN EXECUTE E'DO \'BEGIN SET ROLE x; PERFORM f(); END\''; END $$;     -> []   (nested E literal)
DO E'BEGIN GRANT r TO CURRENT_USER; END';                            -> R4 (control: a space, not \n)
```

The same root cause fails CLOSED in three new ways. This is a gate with no opt-out:
- `DO E'BEGIN\nUPDATE t SET role = \'a\';\nEND'` is refused as R1. The first word is read as `nUPDATE`, so the column-assignment exemption misses.
- `DO E'BEGIN SET ROLE x;\nRESET ROLE; END'` is refused as R1 `unclosed`. `\bRESET` fails after `n`.
- An `E` string inside an `E` body (`E\'a\\\'b\'`) makes the whole file fail to lex.

The header is untrue for this shape. The R1 paragraph says the body "has its unescaped text classified with every rule here". Limitation 11 names non-decoding only for `U&` ("a `U&` body is read as an ordinary literal, so a `\XXXX` escape inside it is not decoded"), which implies an `E` body IS decoded. The code comment at 723-724 ("`E` strings go through the escape-aware reader") reads the same way. The fixture pins only an escape-free `E` body (line 40), so nothing catches this. Its comment at line 36 also says the body "is read as an ordinary literal", which is wrong for `E`.

Context, not a second finding: `EXECUTE E'\nSET ROLE x'` and `EXECUTE E'SET ROLE\tx'` give `[]` both before and after round 2. The cause is the same raw escape text in `executeLiterals`, which also uses `readStringLiteral`.

**Fix:** Decode the escapes in `readStringLiteral`'s escaped branch, instead of copying the pair:
- `\'` becomes `'` and `\\` becomes `\`;
- `\n`, `\r`, `\t`, `\b` and `\f` become ONE SPACE, not a newline. A real newline would shift the line mapping, which is correct today only because nothing is decoded;
- any other `\c` becomes `c`;
- octal, `\xHH` and `\uXXXX` are named in limitation 11 if they are left undecoded.

```js
if (escaped && src[j] === "\\") {
  const c = src[j + 1] ?? "";
  text += /[nrtbf]/.test(c) ? " " : c;   // \' -> ', \\ -> \, \n -> space
  j += 2;
  continue;
}
```

The decoding also fixes the `executeLiterals` context row above. The other caller, `setConfigTargetsRole`, only compares the text to `role`, so decoding is safe there.

Add RED shapes to `r1-single-quoted-body.red.sql` (`DO E'BEGIN\nSET ROLE fixture_role;\nPERFORM public.fixture_fn();\nEND';`) and to the R4 red fixture (`DO E'BEGIN\nGRANT … TO CURRENT_USER;\nEND';`), and raise the two counts. The current code yields the old counts, which is the RED. Correct "unescaped" in the R1 paragraph, limitation 11 and the fixture comment at line 36.

## Info

These are LOW or Info. Per the 2026-11-14 TODOS rule they are recorded here only and are not booked in `TODOS.md`.

### IN-R3-01 (LOW): a nested body whose switch is not its first statement is refused twice, so the fix report's "avoids double-counting" claim is untrue for that shape

**File:** `scripts/lint-migration-role-switch.mjs`, `executeCarries` (lines 542-563) and the nested-literal loop (lines 666-674)
**Issue:** `executeCarries` splits the literal on `;` without regard to the nested body's quotes. When the switch is the body's second statement, its segment begins with `SET`, so the anchored `SWITCH_SEGMENT_RE` fires R3. The new nested read fires R1 on the same switch as well. The rules differ, and with a multi-line body the lines differ too, so `push` does not dedupe them:
- `EXECUTE 'DO ''BEGIN NULL; SET ROLE x; PERFORM f(); END'''` gives R1 plus R3. At `0ee948f99` it gave R3 only.
- The multi-line form gives R1 on line 5 and R3 on line 3.

The file is correctly refused either way, and only the refusal count is inflated. The Fix-round-2 note says `nestedOnly` "is also what avoids double-counting a switch R3 already refused on the same literal". That holds only when the switch is the body's first statement, which is the only shape the fixtures carry.

Pre-existing and not new (same at `0ee948f99`): the same split makes `EXECUTE 'DO ''BEGIN NULL; SET ROLE x; RESET ROLE; END'''` an R3 `unclosed` over-refusal.
**Fix:** None required. If wanted, skip the R3 segment test for a literal whose text the nested read already classified as a body.

### IN-R3-02 (LOW): one nested body that fails to lex drops the refusals of its sibling bodies in the same literal

**File:** `scripts/lint-migration-role-switch.mjs`, lines 666-668 together with line 732
**Issue:** Inside a nested classification, a quoted body that does not lex makes `classifySource` return `{error}` for the WHOLE literal (line 732). The caller then `continue`s and discards every refusal from that literal, including those from bodies that did lex. The probe below lexes on its own; only its second body does not. It gives `[]`:

`EXECUTE 'DO ''BEGIN SET ROLE x; PERFORM f(); END''; COPY t FROM stdin WITH CSV QUOTE AS ''"'''`

It was also `[]` at pre, because nothing nested was read then, so this is incomplete closure rather than a regression. Limitation 11 names only "a literal fragment that does not lex on its own". In practice an inner body fails to lex only through the WR-R3-01 escape mis-lex or the IN-R3-03 shape, so the case is contrived.
**Fix:** In nested mode, `continue` past the failing body instead of returning, or name the case in limitation 11.

### IN-R3-03 (Info): `COPY … QUOTE AS '"'` fails the whole file as unlexable, and the `E` form is new

**File:** `scripts/lint-migration-role-switch.mjs`, `QUOTED_BODY_RE` loop (lines 708-732)
**Issue:** `AS` followed by a literal is taken as a body. In `COPY t FROM stdin WITH CSV QUOTE AS '"'` that body is `"`, which does not lex, so the file is refused as "could not be lexed". The plain form behaves the same at `0ee948f99`, from the round-1 code. Only `QUOTE AS E'"'` is new in round 2. The failure is closed and loud, and the corpus carries no such statement.
**Fix:** None required. If it ever bites, skip an `AS` whose preceding word is `QUOTE`, `DELIMITER`, `NULL` or `ESCAPE`.

---

_Reviewed: 2026-12-07T23:25:00Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: standard_

## Silent-failure-hunter round 3

Same root cause as WR-R3-01: `EXECUTE E'DO \'BEGIN SET ROLE x; PERFORM f(); END\''` is accepted because `readStringLiteral` keeps `\'` raw. LOW (recorded only): the "does not lex on its own" skip in the EXECUTE nested-body path is silent; the limitation text naming it is accurate. LOW (invalid SQL): `DO LANGUAGE "pl""x" '..'` is skipped.

## Fix round 3

**WR-R3-01: fixed (requires human verification, logic change in a classifier).** Commit `fbb8fc953` `fix(278): WR-R3-01 decode E-string escapes before classifying a body`.

`readStringLiteral`'s escaped branch now decodes: `\'` becomes `'`, `\\` becomes `\`, `\n \r \t \b \f` become one space (real newline characters are kept, so the line mapping does not shift), any other `\c` becomes `c`, and a trailing lone backslash stays. Octal, `\xHH` and `\uXXXX` are not decoded and are named in limitation 11. Corrected the header R1 paragraph ("unescaped text"), limitation 11, the body-loop code comment and the red fixture comment.

Fixtures: `r1-single-quoted-body.red.sql` gained `DO E'BEGIN\nSET ROLE ...\nEND'`, a `CREATE FUNCTION ... AS E'...\n...'` body and `EXECUTE E'DO \'BEGIN SET ROLE ...\''` (count 11 to 14). `r4-grant-role-to-current-user.red.sql` gained `DO E'BEGIN\nGRANT ... TO CURRENT_USER;\nEND'` (count 5 to 6). `r1-set-role.green.sql` gained the two accepted shapes `DO E'BEGIN\nUPDATE t SET role = \'a\';\nEND'` and `DO E'BEGIN SET ROLE x;\nRESET ROLE; END'`.

RED (fixtures and counts raised, code not yet fixed), verbatim:

```
SELF-TEST FAIL: r1-set-role.green.sql was REFUSED (R1-set-role at line 46, R1-set-role at line 47) - the refusal fires on a shape it must accept.
SELF-TEST FAIL: r1-single-quoted-body.red.sql was refused 11 time(s) under R1-set-role, expected 14 - a shape in it is no longer seen.
SELF-TEST FAIL: r4-grant-role-to-current-user.red.sql was refused 5 time(s) under R4-grant-role-to-current-user, expected 6 - a shape in it is no longer seen.
```

GREEN after the fix, verbatim:

```
lint-migration-role-switch self-test OK (4 refusals, red+green each.)
  legs: 9 red, 5 green; floor 4.
lint-migration-role-switch: corpus 358 migration(s), 212 GRANT statement(s), 21 dynamic EXECUTE(s), 12 set_config call(s) inspected; 0 refusal(s).
```

Ad hoc probes after the fix (not pinned in fixtures): `DO E'BEGIN\nEXECUTE \'SET ROLE x\';\nPERFORM f();\nEND'` gives R3, `EXECUTE E'\nSET ROLE x'` gives R3, an `E` string inside an `E` body (`E\'a\\\'b\'`) lexes without error, and a real newline body still maps to the right line (`@2`). R3's literal-level reading of `E` literals still refuses its red fixture (self-test green).

`npx vitest run src/__tests__/lint-migration-role-switch.test.ts src/__tests__/lint-migration-data-dependence.test.ts`: 2 files, 36 tests passed. `npm run typecheck`: clean.
