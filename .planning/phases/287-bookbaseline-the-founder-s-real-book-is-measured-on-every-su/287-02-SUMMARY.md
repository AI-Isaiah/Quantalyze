---
phase: 287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su
plan: 02
subsystem: records
tags: [checks-script, self-test, tdd, citation-grammar, name-binding, leak-scan, capture-seal]

requires:
  - phase: 287
    provides: "287-CAPTURE-PROTOCOL.md (plan 01): the contract the script parses"
provides:
  - "287-CHECKS.mjs: checks 1 to 7, --require-capture, --files, --protocol, --self-test"
  - "A synthetic capture and synthetic tables that every later plan can use as a worked example of the cell grammar"
affects: [287-03, 287-04, 287-05, 287-06, 287-07, 298]

actuals:
  tokens: "22,067"
  tasks: 2
  commits: 4
plan_head_before: head cac2ce8e5
plan_head_after: head 57c8f5dfb

tech-stack:
  added: []
  patterns:
    - "Every check is a function over a context object and returns a status and detail lines, so main and the self-test call the same code in process"
    - "The self-test builds a synthetic capture, mutates one thing per arm, and a mutation helper throws when its target text is absent, so no arm can be vacuous"
    - "Leak patterns and planted test strings are built from parts at runtime, so the script's own source matches none of its hard classes"

key-files:
  created:
    - .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-CHECKS.mjs
  modified: []

key-decisions:
  - "The contract is parsed at run time from the protocol (closed non-values, label-column headers, the census-class table, the forbidden-field list, the table headers), and an empty parse exits 2"
  - "An optional --protocol path exists so the self-test can point check 7 at a protocol copy whose census table is deleted"
  - "Check 2 compares a citation against the cell text left after every bracket span is removed, so the digits of a row label inside a citation can never satisfy a comparison"

requirements-completed: [BASE-01, BASE-02, BASE-03]

duration: 13 min
completed: 2026-12-20
status: complete
---

# Phase 287 Plan 02: Checks script Summary

**One tracked script (`287-CHECKS.mjs`, 88,265 characters, node builtins only) implements the seven checks against the capture protocol, and its self-test turns 105 arms RED on planted defects while 105 of 105 bite.**

## Performance

- **Duration:** 13 min, from a start time written to disk after the initial reads (about 3 min of orientation came before it).
- **Tasks:** 2 of 2, each as a RED commit then a GREEN commit.
- **Files:** 1 created, in the phase directory only.

## Accomplishments

- Task 1: the interface (`[--require-capture] [--files a,b] [--protocol p] <n>...|all`, `--self-test`), the table and cell parsers, the contract readers, and checks 1 to 4.
  - Check 1 fails a data cell with neither a citation nor a closed non-value, naming file, line and column header, and fails an empty scan.
  - Check 2 resolves each citation through labels.json (`^(id-\d+)(-.+)?$`, so `id-0` and `id-02` stay distinct) and compares at the cell's written precision. It fails a missing row, a duplicated row and a mismatched value, and translates ordinal values before comparing.
  - Check 3 requires every read-time column to cite a time field or hold an explicit non-value, every `Key-list balance read time` to read `not dated`, and every per-request Part D row to read `no stored computed_at (computed per request)`.
  - Check 4 redoes the Part B2, Part C and Part B1 arithmetic from the table alone.
- Task 2: checks 5 to 7.
  - Check 5 compares the two bracket witnesses by book. The screen book may not move, and another book may move only when the manifest names it on a `moved during capture` line.
  - Check 6 recomputes the sealed sha256 values, the Rows counts and the marker answer, and refuses a forbidden field name at any depth or a UUID-shaped value in any raw file, screen files included.
  - Check 7 runs the hard classes over every file of the phase directory, the parity names, the bare digit-run rule, the whole-token names scan and every arm of the name-binding rule over the deliverables, a REVIEW pass over the non-deliverables, and the 7b diff scope.
- The self-test parses its census-class arms out of the real protocol's table, so a table that parsed empty prints `self-test: FAIL census-table` instead of passing vacuously.

## TDD record

### RED, Task 1 (before any check body existed)

Command: `node 287-CHECKS.mjs --self-test` against stub check bodies, exit 1. The target was the self-test's own arms, each failing on its planned assertion (the named defect class absent from the output), not on a crash: `node --check` was clean and every failure line is an arm verdict. Verbatim:

```text
self-test: FAIL c1-no-citation  (expected FAIL with no-citation, got PASS: check 1: PASS (stub))
self-test: FAIL c1-empty-scan  (expected FAIL with empty-scan, got PASS: check 1: PASS (stub))
self-test: FAIL c2-digit-changed  (expected FAIL with value-mismatch, got PASS: check 2: PASS (stub))
self-test: FAIL c2-row-missing  (expected FAIL with row-missing, got PASS: check 2: PASS (stub))
self-test: FAIL c2-row-duplicated  (expected FAIL with row-duplicated, got PASS: check 2: PASS (stub))
self-test: FAIL c2-ordinal-wrong-label-fails  (expected FAIL with value-mismatch, got PASS: check 2: PASS (stub))
self-test: FAIL c2-empty-scan  (expected FAIL with empty-scan, got PASS: check 2: PASS (stub))
self-test: FAIL c3-read-time-no-field  (expected FAIL with no-time-field, got PASS: check 3: PASS (stub))
self-test: FAIL c3-key-list-balance-not-dated  (expected FAIL with balance-not-dated, got PASS: check 3: PASS (stub))
self-test: FAIL c3-per-request-row  (expected FAIL with per-request-undated, got PASS: check 3: PASS (stub))
self-test: FAIL c4-sigma-off  (expected FAIL with sigma-off, got PASS: check 4: PASS (stub))
self-test: FAIL c4-count-mismatch  (expected FAIL with count-mismatch, got PASS: check 4: PASS (stub))
self-test: FAIL c4-null-anchor  (expected FAIL with null-anchor, got PASS: check 4: PASS (stub))
self-test: FAIL c4-curve-minus-sigma-off  (expected FAIL with diff-off, got PASS: check 4: PASS (stub))
self-test: FAIL c4-holdings-sum-off  (expected FAIL with holdings-off, got PASS: check 4: PASS (stub))
self-test: FAIL c4-no-part-c  (expected FAIL with no-part-c, got PASS: check 4: PASS (stub))
self-test: FAIL exit-3-capdir-unset  (expected exit 3 with NOT RUNNABLE, got 0)
self-test: FAIL exit-1-require-capture  (expected exit 1, got 0)
self-test: FAILED 18 of 26 arms
```

The 8 arms that passed against stubs are the clean-fixture arms, the must-pass ordinal arm and the two exit-code arms that need no check body. Semantic assessment: the clean arms pass vacuously by design under stubs and become meaningful at GREEN, where the verbose run showed check 1 scanning 118 cells, check 2 resolving 92 of 92 citations, check 3 reading 24 time cells and check 4 reading 1 book.

### GREEN, Task 1

```text
self-test: 26/26 arms bite
```

Task 1's recorded behavior outputs, CAPDIR unset:

```text
$ node 287-CHECKS.mjs 2          -> exit 3
check 2: NOT RUNNABLE (capture absent)
$ node 287-CHECKS.mjs --require-capture 2   -> exit 1
check 2: FAIL (capture required, and it is absent)
```

### RED, Task 2

Against stub bodies for checks 5 to 7 (with the census-table and forbidden-field readers already in), exit 1, `self-test: FAILED 51 of 99 arms`. The first lines, verbatim:

```text
self-test: FAIL c5-screen-book-moved  (expected FAIL with screen-book-moved, got PASS: check 5: PASS (stub))
self-test: FAIL c5-screen-book-row-count  (expected FAIL with screen-book-moved, got PASS: check 5: PASS (stub))
self-test: FAIL c5-other-book-moved-unexplained  (expected FAIL with other-book-moved, got PASS: check 5: PASS (stub))
```

and the last, `self-test: FAIL c7-census-table-missing-exits-2  (expected exit 2 with the census message, got 0)`. The 48 arms that passed are the clean arms and the must-pass arms, which cannot fail against a check that never fires. Their biting is shown below by the probes.

### GREEN, Task 2

```text
self-test: 105/105 arms bite
```

(99 arms plus 5 diff-scope arms against a throwaway git repository and one case-sensitivity arm, added after the probes below.)

### Probes: the self-test must itself be able to fail

Twenty-five one-line neuterings of the script (a rule disabled or loosened, applied to a scratch copy, never to the tracked file) were run through `--self-test`. Each made at least one named arm fail, and the arms that fire are the ones that should:

| Neutering | Arm that failed |
|---|---|
| name-binding rule off | the census-class arms |
| whole-token boundary off | the longer-word must-pass arm |
| labelled-sha strip off | the labelled all-digit must-pass arm |
| 40-hex strip off, letter-sha strip off | their must-pass arms |
| exempt fields ignored | the exempt-field must-pass arm |
| single-key rule loosened to one-or-more | the two-key-label must-pass arm |
| collision list ignored | the collision must-pass arm |
| name match made case-insensitive | none, until a case-sensitivity arm was added; it then bit |
| seal comparison off, Rows comparison off, marker rule off | their seal, Rows and marker arms |
| cell comparison always true | the changed-digit arms |
| screen-book rule off | the three screen-book arms |
| nested-field walk off, UUID test off | the nested-field and UUID arms |
| capture directory shown after the root-relative form | the display-path arm |
| `--require-capture` conversion off | the exit-1 arms |
| 7b path rules off, release-commit exclusion off | the three diff-scope arms |

## Verification

- `node scripts/verify-plan-anchors.mjs` on this plan: exit 0, 4 claims checked.
- `node --check` on the script: exit 0.
- `--self-test`: `self-test: 105/105 arms bite`, exit 0.
- CAPDIR unset, `node 287-CHECKS.mjs 5 6 7` on the real phase directory: exit 3. Checks 5 and 6 print `NOT RUNNABLE (capture absent)`; check 7 prints `PASS (files 14, deliverables 2)` with the detail lines `names scan: NOT RUNNABLE (capture absent)` and `capture-path scan: NOT RUNNABLE (CAPDIR unset)`.
- The same with `--require-capture`: exit 1. Checks 5 and 6 are `FAIL (capture required, and it is absent)`, and check 7 is `FAIL` with one problem, `names-scan-absent`.
- `node 287-CHECKS.mjs 7` on the real phase directory, before this SUMMARY existed: `check 7: PASS`. 14 files were scanned for the hard classes, including the script itself, so the script's source matches none of its own hard classes. Its 7b detail lists only `.planning/` paths, 15 changed by non-release commits since the merge base and 3 by the 287 plan commits.
- The REVIEW digit-run hits, all read: 15, being one migration timestamp in RESEARCH and the two estimate lines (`tokens` and `raw_tokens`) in each of the seven PLAN files. All benign, and none is a failure.
- Checks 1, 3 and 4 with no BASELINE or BASE03 yet: each reports FAIL on an empty scan (zero cells), exit 1. That is the intended answer for an absent file, so Plans 03 and 04 must run them only on a file they have written.

Not verified, stated plainly:
- The script was never run against a real capture, because none exists yet. Every check is proven on the synthetic one, whose tables follow the protocol's headers. Plan 03's first run against the real capture is the first contact with real row shapes.
- The planning-hygiene lint (`scripts/check-planning-hygiene.ts`) was not run, because `node_modules` is absent in this worktree.
- Check 7's local-username scan ran against the executing user's name. It cannot be shown in output, by design, so only its synthetic arm proves it.

## Decisions Made

- **Contract read at run time.** The closed non-values, the label-column headers, the census-class table, the forbidden-field list and the table headers come from the protocol. A parse that comes back empty exits 2 with a message and never passes. The forbidden list is read after removing the parenthetical `(the names stem alone excepted)`, so `names` is not itself forbidden.
- **`--protocol <path>`.** Not in the plan's interface line. It is the only way an arm can run check 7 against a protocol copy whose census table is deleted and observe exit 2.
- **A citation is compared against the cell text outside every bracket span.** Digits in a label such as a key label can never satisfy a comparison.
- **Detail format.** Every detail line is `  - <file>:<line> <slug>: <message>`, where the slug names the arm. Raw values are never printed in a mismatch line.

## Interpretations Plans 03 to 07 must follow

These are places where the protocol left the cell form open and the script fixed it. Each is exercised by the synthetic tables inside the script.

1. A `[c:...]` citation sits beside its value in the cell, for example `$1,500 [c:holdings#<key label>.holdings_contribution_usd]`. A cell holding several citations must show every cited value. A `[d:...]` computed cell lists its inputs as `[c:...]` tokens or `col:<header>`, and its own printed value is not compared by check 2 (check 4 judges it).
2. A citation to a string that is a book or key ordinal in the raw file is written in the tracked cell as the label (`id-<n>` or `id-<n>-VENUE-<k>`), and check 2 translates before comparing.
3. A `read time` cell may carry a citation inside a `[d:...]`. Check 3 accepts a time field anywhere in the cell, where a time field is one whose name ends in `_at`, `asof`, `_day` or `_date`.
4. Check 4 finds Part B2 rows by a Key that starts with the book label and a dash, and counts a row as counted when `Counted in curve` starts with `yes`. The first number of `Counted keys`, `anchor_usd (USD)`, `Σ anchor_usd, counted (USD)`, `Curve last point (USD)` and `Curve minus Σ anchors (USD)` is read after removing bracket spans and ISO dates. `Allocation equity (USD)` must carry `approx <amount>` in plain text.
5. Check 5 reads the manifest's `moved during capture` lines. A moved book is named by its label (`id-<n>`) on a line that also says `moved during capture`, and `id-0` does not count for `id-02`.
6. Check 6 finds the sealed table by its headers `Stem`, `Rows` and `sha256`, and the marker answer by a row whose first cell is `Marker answer`. The `Rows` cell is an integer, grouped or not.
7. Check 7's names scan needs `names.json` beside the sealed files, and a hit never prints the name.

## Deviations from Plan

### Auto-fixed Issues

None needed fixing after the fact: no check had to be re-implemented after its self-test.

### Additions beyond the plan text

**1. [Rule 2 - Missing critical functionality] A diff-scope self-test**
- **Found during:** Task 2, while probing whether 7b could fail.
- **Issue:** the plan asks for check 7b but its arm list does not cover it, and the phase's "records only" claim rests on it. A check that cannot fail is not a check.
- **Fix:** five arms build a throwaway git repository and plant a source-path commit, a plan commit outside the phase directory, a release commit that must be excluded, a records-only commit that must pass and an unmeasurable repository that must fail loud.
- **Commit:** head 57c8f5dfb

**2. [Rule 2 - Missing critical functionality] A case-sensitivity arm for the names scan**
- **Found during:** the probe table above. Neutering case-sensitivity made no arm fail.
- **Fix:** one must-pass arm shows a name in another case does not trip the scan, which is the plan's stated rule.
- **Commit:** head 57c8f5dfb

### Other deviations

- The plan's RED requirement for Task 1 is met by stub check bodies, not empty ones, so that the run fails as arm verdicts and not as crashes.
- The census-class table and forbidden-field list readers were written in the Task 2 RED commit, because the Task 2 arms need them. Their arms (`census-table`, `c6-forbidden-list-parse`) passed at that commit.
- The broken-windows ledger (`.planning/WINDOWS.md`) was not appended to. The phase constraint forbids any change outside the phase directory.
- STATE.md and ROADMAP.md were not touched, as instructed for this sequential run.
- The supplied-root pin ran in a trimmed form (the same `git -C` toplevel comparison without the Windows drive-letter branches), not the verbatim script.

## Authentication Gates

None.

## Known Stubs

None. The stub bodies existed only in the two RED commits and are gone from the file.

## Threat Flags

None. The plan adds a tracked script that reads local files and runs read-only git commands, with no endpoint, auth path or schema change.

## Commits

- head 683447f9a: Task 1 RED, self-test arms and synthetic capture for checks 1 to 4
- head 1d5081c4e: Task 1 GREEN, checks 1 to 4
- head 081e7cb45: Task 2 RED, arms for checks 5 to 7
- head 57c8f5dfb: Task 2 GREEN, checks 5 to 7 and the diff-scope arms

## Self-Check: PASSED

- FOUND: `287-CHECKS.mjs` in the phase directory
- FOUND: head 683447f9a, head 1d5081c4e, head 081e7cb45 and head 57c8f5dfb as ancestors of HEAD
- The only path changed between the plan base (head cac2ce8e5) and HEAD, before this SUMMARY, is the script, so nothing outside the phase directory changed
- No file was deleted by any commit
