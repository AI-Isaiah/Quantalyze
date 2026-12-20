---
phase: 287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su
plan: 03
subsystem: records
tags: [capture, seal, manifest, tracer, citation-grammar, reconciliation-table]

requires:
  - phase: 287
    provides: "287-CAPTURE-PROTOCOL.md (plan 01) and 287-CHECKS.mjs (plan 02)"
provides:
  - "287-CAPTURE-MANIFEST.md: the 2026-12-20 capture sealed, 24 files with Rows and sha256, and the check output"
  - "287-BASELINE.md: every Part heading with its header rows, plus the tracer key's cited rows in Parts A, B1, B2 and D"
  - "Protocol section 11: the one amendment of the capture"
affects: [287-04, 287-05, 287-06, 287-07, 298]

actuals:
  tokens: "4,227"
  tasks: 1
  commits: 1
plan_head_before: head fcd80a7ba
plan_head_after: head d6b215778

key-files:
  created:
    - .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-CAPTURE-MANIFEST.md
    - .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-BASELINE.md
  modified:
    - .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-CAPTURE-PROTOCOL.md

key-decisions:
  - "The bind-after amendment is a read-form change, so it is recorded in protocol section 11 only and the section 7 bind block is left untouched"
  - "The tracer's mark cell carries the native fields (nav_native, native_unit, price_day) and not open_pnl_usd, so no single-key open-P&L figure is printed beside a census-adjacent field"

requirements-completed: []

duration: about 6 min by the clock (the start was not written to disk at the beginning of the run)
completed: 2026-12-20
status: complete
---

# Phase 287 Plan 03: Capture seal and tracer key Summary

**One night's reading (2026-12-20) is sealed in a tracked, id-free manifest of 24 files, and the screen book's MT5 BTC key crosses every surface as 35 cited cells that checks 6, 5, 1, 2, 3 and 7 all pass against the real capture.**

## Performance

- **Duration:** about 6 min by the clock. The start time was not recorded at the beginning of the run, so this is read from the wall clock at the end, against the capture's own end time.
- **Tasks:** Task 2 only. Task 1 (the capture) is the phase agent's, and the resume signal read "capture written: 22 raw files".
- **Files:** 2 created and 1 modified, all in the phase directory.

## Accomplishments

- **Completeness (step 1).** Every raw file is a JSON array. `roster`, `holdings`, `supersession`, `marks`, `anchors` and `returns` each hold 30 rows with exactly the roster's 30 keys. `mt5-credit` holds 12 rows: 11 MT5 keys, which are exactly the roster's MT5 keys, plus one `all-mt5` row. `curve` holds 6 rows for 6 books. `identity` holds 30 key rows. `bind-before` and `bind-after` hold 36 rows each and are byte-identical.
- **Amendment (step 2).** One entry, `bind-after`. See Deviations. Plan 01 Task 2's static gate was re-run verbatim after the edit: `14 cte blocks, 0 differ`, exit 0.
- **Manifest (step 3).** `## Capture`, `## Sealed files` (24 rows) and `## Witness and completeness checks` with the pasted output. The marker answer is verbatim and cites `marker#_.which_database`.
- **Tracer (steps 4 and 5).** Screen book is id-17. Its MT5 key with a BTC account currency and the lowest ordinal is `id-17-MT5-2`, the only BTC key in that book, so no fallback was needed.
- **Checks (step 6).** The first run and the run after the manifest was filled both pass:

```text
check 1: PASS (cells 26, files 1)
check 2: PASS (citations 35, resolved 35)
check 3: PASS (read-time cells 8)
check 5: PASS (books 6, moved 0)
check 6: PASS (files 24)
check 7: PASS (files 17, deliverables 5)
```

Exit 0. Check 7's REVIEW lines (15 digit runs in the non-deliverables, all in the PLAN files' estimate lines and one research migration timestamp) are unchanged from Plan 02 and are not failures.

## The tracer key, cell by cell

Tracer key label: `id-17-MT5-2` (raw ordinal `b3-MT5-2`). Native unit BTC.

| Part and cell | Surface it came from |
|---|---|
| A: Venue, Unit, State, Created, id stamped, Strategy link, Scope | `roster` (stored `api_keys` columns and the backing-strategy count) |
| B1: Key-list balance, DB (USD), plus its native balance and close day | `roster` (`account_balance_usdt`, `account_balance_native`, `account_balance_usdt_close_date`) |
| B1: Key-list balance read time | closed non-value `not dated` (no write timestamp exists) |
| B1: Key-list screen | `scr-exchanges` `balance_text`, verbatim, the founder's signed-in browser on the key list |
| B1: Holdings contribution, read time, rows | `holdings` (`holdings_contribution_usd`, `newest_updated_at`, `spot_rows`, `derivative_rows`, `null_pnl_rows`, `latest_asof`) |
| B2: Venue's last reading as stored | `holdings` (`mt5_equity`, `mt5_balance`, `mt5_currency`), read time `newest_updated_at` |
| B2: Mark nav_usd with its native fields, read time | `marks` (`nav_usd`, `nav_native`, `native_unit`, `price_day`, `latest_marked_at`) |
| B2: anchor_usd, read time | `anchors` (`anchor_usd`, `anchor_asof`) |
| B2: Anchor basis | `[d:map ...]` over `anchors` (`anchor_asof`, `nav_mark_marked_at`, `nav_mark_mark_day`, `anchor_null_reason`) and `curve` `inputs_anchor_asof`: arm 1 |
| B2: Counted in curve | `[d:compare ...]` over `anchors` `anchor_usd` and the three `curve` exclusion lists: yes |
| B2: Agreement | `circular`, `[d:compare ...]` over `anchors` `anchor_usd` and `nav_mark_nav_usd` |
| D: Key list row | `scr-exchanges` (`balance_text`, `read_at`) beside the `roster` columns it binds to |

Readings of the cells, for Plans 04 and 05 to compare against:
- The key-list balance, the holdings contribution, the mark and the anchor all read $160 at whole-dollar precision. The screen shows `Balance 0.003394 BTC · ≈ $160 at Dec 19, 2026 close`: 0.003394 is the six-place display of the stored 0.00339403 BTC, and the dollar figure matches the stored `account_balance_usdt`.
- The MT5 equity and balance stored on the holdings row are equal (0.00339403 BTC each).
- The anchor is the stored mark itself: `anchor_asof` equals `nav_mark_marked_at` to the second, the mark day equals the book's `inputs_anchor_asof` (the label day), and `anchor_null_reason` is null. That is arm 1, so Agreement reads `circular` and carries no independent check of the venue reading.
- The book's `n_keys` equals its 8 roster keys, all 8 have a non-null anchor, and the three curve exclusion lists are null, so the key is counted.

### Cells that needed a closed non-value

Only `Key-list balance read time` and `Part D Source read time` for the key-list row, both `not dated`, as RESEARCH section 3.1 and check 3 require. No other cell needed one.

### The jq transform behind each cell

`<capture-dir>` is the capture directory; `<scratch>` is the session scratch directory, which only held copies of the tracked files for negative controls.

```text
# Part A
jq '.[]|select(.key=="b3-MT5-2")|{venue,unit,is_active,sync_status,created_at,id_stamped,backs_strategy,strategy_links,history_inclusion}' <capture-dir>/raw/roster.json
# Part B1, key-list DB and Part D stored value
jq '.[]|select(.key=="b3-MT5-2")|{account_balance_usdt,account_balance_native,account_balance_usdt_close_date}' <capture-dir>/raw/roster.json
# Part B1 and Part D screen text and its read time
jq '.[]|select(.key=="b3-MT5-2")|{balance_text,read_at}' <capture-dir>/raw/scr-exchanges.json
# Part B1 holdings, and Part B2 venue reading
jq '.[]|select(.key=="b3-MT5-2")|{holdings_contribution_usd,newest_updated_at,spot_rows,derivative_rows,null_pnl_rows,latest_asof,mt5_equity,mt5_balance,mt5_currency}' <capture-dir>/raw/holdings.json
# Part B2 mark
jq '.[]|select(.key=="b3-MT5-2")|{nav_usd,nav_native,native_unit,price_day,latest_marked_at}' <capture-dir>/raw/marks.json
# Part B2 anchor, anchor basis and agreement
jq '.[]|select(.key=="b3-MT5-2")|{anchor_usd,anchor_asof,anchor_null_reason,nav_mark_marked_at,nav_mark_mark_day,nav_mark_nav_usd}' <capture-dir>/raw/anchors.json
# Part B2 counted in curve and the label day
jq '.[]|select(.book=="b3")|{inputs_anchor_asof,n_keys,unpriced_native_keys,no_capital_exited_keys,failing_key_exits}' <capture-dir>/raw/curve.json
# Rounding: USD cells are the stored decimal rounded half away from zero to whole dollars; BTC cells are the stored decimal as written.
```

### Manifest figures

- `names_collisions` from the context file: 5 (a count only).
- Sealed files: 24, being the 22 raw files plus `labels` and `names`. `labels` has 6 books and `names` has 30 entries.

## Deviations from Plan

### Deviations

**1. [Recorded interpretation] The amendment goes to protocol section 11 only, not into the section 7 `bind` block**
- **Found during:** step 2.
- **Issue:** the plan says to replace the stem's block in section 7 with the corrected SQL. The one amendment entry is not a corrected query: the committed `bind` query was run unchanged, wrapped in a CTE, and the second read returned a row count, one digest and a per-row digest list instead of the 36 rows. The digest equalled the one computed locally over the first read, so `raw/bind-after.json` is a byte copy of `raw/bind-before.json`.
- **Fix:** section 11 records stem, error class, what changed and the capture day, and states that section 7 is left as it stands because it is still the query that produced `bind-before`. Replacing the block with the wrapped form would have made the protocol differ from the query that ran. The digest value is not written in tracked text.
- **Consequence to know:** check 5's bracket comparison on this capture compares `bind-before` with a copy of itself, so the proof that no witness moved rests on the digest equality the phase agent reported, not on two independent row sets. The check passes, and this limit is stated in the manifest's Bracket row.
- **Commit:** head d6b215778

**2. [Rule 2 - Missing functionality] Read times for `labels` and `names` come from timestamp files**
- **Issue:** the plan takes each Read (UTC) from the context file's `file-<stem>.read_at`, and the context file carries a row per raw file only.
- **Fix:** the manifest uses the phase agent's timestamp files written beside `labels.json` and `names.json`, and says so under the table. Only those two timestamp files were opened; `names.json` was never opened.
- **Commit:** head d6b215778

### Observations, not fixed

- The capture's recorded start time (04:03:34Z) is the `drain-jobs` read. The `marker` and `drain` reads precede it by under a minute and are listed with their own read times. The manifest says so.
- The two ad hoc reads outside section 7 are described in the manifest Capture table and here, with no SQL text because it contained account numbers. They were two read-only SELECT statements run by the phase agent: one mapped the three broker reports on disk to MT5 key ordinals (its result is reflected only in the sealed per-key verdict rows of `broker-credit`, and per protocol section 9 the mapping is held by the phase agent alone), and one probed equity minus balance minus open P&L per day on two MT5 keys and was discarded as unusable because holdings and marks are read at different times of day. Neither result is sealed.
- The screen's `/allocations?tab=risk` landed on `/allocations` and the `#risk` section rendered the needs-history line (the `scr-risk` route note). Nothing in this plan cites it.

### Interpretations Plans 04 and 05 should reuse (the forms that passed on real data)

1. A cell holding several stored values separates them with `;`, each followed by its own `[c:...]`.
2. `Anchor basis` reads `arm <n> [d:map [c:...] ...]`, with the citations in brackets inside the `[d:...]`.
3. `Counted in curve` reads `yes` or `no` followed by `[d:compare ...]` over the anchor and the three curve exclusion lists (cited with the book label as the row, for example `curve#id-17`).
4. `Agreement` reads `circular` followed by `[d:compare ...]` over the anchor and the mark's `nav_mark_nav_usd`.
5. Part A `Scope` is `history_inclusion`, which is `null` for this key.
6. A per-key open-P&L figure is not printed (see Key decisions). Part B2's mark cell stops at the native fields.

### A limit of check 2 found by a negative control

Changing one of two equal values inside a single cell did not turn check 2 red: the cell for the venue reading holds the MT5 equity and balance, both 0.00339403 BTC, so the unchanged balance token satisfied the changed equity citation. Check 2 compares a citation against every number token of its cell, not against its own span, so equal-valued citations in one cell mask each other. Three other mutations (a changed dollar figure, a changed day and a changed row count) went red as intended, and replacing the key-list read time's `not dated` with a day went red under checks 1 and 3. This is a limit of the script, not of the data; Plans 04 and 05 should keep equal-valued citations in separate cells where the table allows it.

## Auth gates

None.

## Known Stubs

None. The Part 0, Part A summary and verdict tables and Part C hold header and separator rows only, by plan: Plans 04 and 05 fill them.

## Threat Flags

None. The plan adds tracked text only. A gitleaks scan of the three tracked files with the repo configuration found no leaks, and check 7 found no leak class.

## Not done, stated plainly

- No entry was appended to the broken-windows ledger, because the phase constraint forbids any change outside the phase directory.
- STATE.md, ROADMAP.md and state.json were not touched, as instructed. BASE-01 to BASE-03 are not marked complete: this plan seals the capture and proves one key, and the full table is Plans 04 to 07.
- Check 4 was not run, as the plan names checks 6, 5, 1, 2, 3 and 7. It has no Part C row to judge yet.

## Commits

- head d6b215778: Task 2, the manifest, the BASELINE skeleton with the tracer rows, and protocol section 11

## Self-Check: PASSED

- FOUND: `287-CAPTURE-MANIFEST.md` and `287-BASELINE.md` in the phase directory, and head d6b215778 as an ancestor of HEAD
- Six Part headings in `287-BASELINE.md`, and 24 rows in the manifest's sealed table
- Raw-file count in the capture: 22
- No file was deleted by the commit
