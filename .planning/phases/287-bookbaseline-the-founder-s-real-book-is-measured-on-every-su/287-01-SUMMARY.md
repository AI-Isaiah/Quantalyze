---
phase: 287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su
plan: 01
subsystem: records
tags: [capture-protocol, read-only-sql, name-binding, citation-grammar, prod-baseline]

requires:
  - phase: 287
    provides: CONTEXT, RESEARCH and the plan set this protocol implements
provides:
  - "287-CAPTURE-PROTOCOL.md: the one contract for the capture, 11 numbered sections"
  - "15 tracked read-only SQL blocks (marker plus 14 stems) under one shared book and key ordinal CTE"
  - "The citation grammar, ten closed non-values, formats, census-class name-binding table and the exact table headers of the deliverables"
affects: [287-02, 287-03, 287-04, 287-05, 287-06, 287-07, 298]

actuals:
  tokens: "17,000"
  tasks: 2
  commits: 3
plan_head_before: head 111c72b3c
plan_head_after: head 92d39a3b3

tech-stack:
  added: []
  patterns:
    - "One shared CTE copied byte for byte into every query block, enforced by a static gate"
    - "Every per-key capture file returns one row per roster key, so its row count is a truncation witness"

key-files:
  created:
    - .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-CAPTURE-PROTOCOL.md
  modified: []

key-decisions:
  - "Table headers are given as literal markdown header and separator rows inside fenced text blocks, one block per deliverable file, so a script can find them by heading and by line shape"
  - "Per-key files use the label field key; the bind file also carries book, and adds one book-<ordinal> row per book so a book with no keys still has a witness"
  - "The census is zero-filled over nine venue slots plus a EUR-any row, so an absence is a citable row with a count of 0"

requirements-completed: [BASE-01, BASE-02, BASE-03]

duration: not recorded (the start time was not captured at spawn)
completed: 2026-12-20
status: complete
---

# Phase 287 Plan 01: Capture protocol Summary

**One tracked, read-only, id-free protocol (`287-CAPTURE-PROTOCOL.md`, 1,211 lines) that fixes every rule, label, citation form, table header, query and screen field of the BOOKBASELINE capture before any PROD read is taken.**

## Performance

- **Duration:** not recorded. The start time was not captured when the executor spawned, and a number written afterwards would be invented.
- **Tasks:** 2 of 2, plus one review-fix commit.
- **Files:** 1 created, in the phase directory only.

## Accomplishments

- Task 1 wrote the contract half: § 1 Rules, § 2 Capture directory (the 22 raw stems and the object shapes of `labels.json`, `names.json` and `amendments.json`, with the collision rule), § 3 Labels, § 4 Citation grammar and formats, § 5 Table contract, § 10 Manifest template and § 11 Amendments.
  - § 4 carries the ten closed non-values in one list, the format rules (USD, BTC, UTC timestamps to the second, `head <sha>`), the comparison rule for check 2, and the name-binding rule with its census-class table (header row copied exactly).
  - § 5 gives the heading and header row of every table of `287-BASELINE.md` and `287-BASE03.md`, and the three cell rules for check 4.
- Task 2 wrote the operational half: § 6 Run order (13 steps with the drain gate and the stop phrases), § 7 Queries, § 8 Screen pass, § 9 Venue documents and broker reports.
  - § 7 holds 15 `~~~sql` blocks: `marker` (byte-equal to the runbook marker) and `drain`, `drain-jobs`, `bind`, `census`, `roster`, `holdings`, `supersession`, `marks`, `anchors`, `curve`, `returns`, `mt5-credit`, `identity`, `names`. Each lists its output columns.
  - 14 blocks begin with an identical shared CTE ending in `-- end shared-cte`.
- A review pass after both tasks fixed three defects (see Deviations).

## Verification

- `node scripts/verify-plan-anchors.mjs` on this plan: exit 0, 12 claims checked.
- Task 1 contract-presence gate: exit 0. It checks the ten closed non-values, the census-class header, the BASELINE and BASE03 contract headings and the `collisions` field. 7 numbered headings were present after Task 1.
- Task 2 static gate, re-run after the review fixes and exit 0: the marker block is byte-equal to the runbook marker (`cmp`), 15 `-- q:` headers, no write keyword on any non-comment SQL line (the keyword list is in the plan's verify block), 14 shared-CTE blocks with 0 differing, and no hard leak class in the file (UUID shape, the account-scoped symbol shape, home and temp path prefixes, the three parity account names). 11 numbered headings are present.
- An extra balance check over the 15 blocks: quotes even, parentheses balanced, one terminating semicolon each.

Not verified, stated plainly:
- No SQL block was parsed by a PostgreSQL parser or executed. No parser was available in this checkout and the phase forbids database access. The 14 query blocks were read end to end for syntax and for UNION column arity and types, which is a read, not a parse. The first execution is the phase agent's capture in Plan 03, which corrects any error through `information_schema.columns` and `amendments.json` (§ 6).
- The planning-hygiene lint (`scripts/check-planning-hygiene.ts`) was not run, because `node_modules` is absent in this worktree. The file carries no home path, no scratch path and no local username (checked by grep).
- The supplied-root pin guard ran in a trimmed form (the same `git -C` toplevel comparison, without the Windows drive-letter branches), not the verbatim script.

## Decisions Made

- Table headers are written as literal header and separator rows in fenced text blocks, one block per deliverable. Plan 02 can find a table by its heading and read its columns from the next header row.
- `bind` returns per-key rows (field `key` and field `book`) and one `book-<ordinal>` row per book, so check 5 groups by `book` and a book with no keys still has a witness.
- `census` is zero-filled. A group-by would emit no row for an absent venue, and check 2 fails a citation whose row is missing, while Plan 04 must cite "no Binance key" and "no EUR account". It returns one row per slot (`okx`, `bybit`, `mt5-usd`, `mt5-btc`, `mt5-eur`, `mt5-other`, `deribit`, `binance`, `sfox`) plus `eur-any`, with `prod_keys_total` and `keys_other_exchange` as coverage witnesses.
- `curve` replaces every key id in the three exclusion lists with a key ordinal and also emits each list's entry count.

## Field names later plans read

For Plans 02 to 07, the flat columns they cite:
- `roster`: `unit`, `is_active`, `sync_status`, `last_sync_at`, `created_at`, `disconnected_at`, `id_stamped`, `account_share_kind`, `share_holder_key`, `same_account_live_keys`, `backs_strategy`, `strategy_links`, `account_balance_usdt`, `account_balance_native`, `account_balance_usdt_close_date`, `history_inclusion`.
- `holdings`: `latest_asof`, `spot_rows`, `derivative_rows`, `null_pnl_rows`, `holdings_contribution_usd`, `newest_updated_at`, `mt5_equity`, `mt5_balance`, `mt5_currency`, `coins`.
- `marks`: `mark_day`, `latest_marked_at`, `nav_usd`, `open_pnl_usd`, native fields, and the census-class pair `open_pnl_zero_marks` and `open_pnl_zero_latest_day`.
- `anchors`: `anchor_usd`, `anchor_asof`, `anchor_null_reason`, `computed_at`, `nav_mark_*`, `flow_count`.
- `curve`: `is_trustworthy`, `degrade_reasons`, `flags`, `refusal`, `n_keys`, `last_equity_usd`, `last_date`, the three exclusion lists and their `_n` counts.
- `returns`: `row_count`, `min_date`, `max_date`, `max_updated_at`.
- `mt5-credit`: `stored_days`, `equal_days`, `latest_equal_day`, `open_pnl_zero_marks`, and on the `all-mt5` row `mt5_keys` and `keys_with_equal_day`.
- `drain`: a `gate-open` row whose `n` is the gate figure. `drain-jobs`: `target`, `attempts`, `error_kind`, plus a `jobs-total` row.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] `marks` emitted a per-key `marks_count`**
- **Found during:** review after Task 2.
- **Issue:** a per-MT5-key mark count is the attribute the v1.18 census binds to a parity name (§ 4), but the census-class table, which the plan says to copy exactly, does not list it. Check 7 would have let a per-key citation of it through.
- **Fix:** removed the column and its CTE from the `marks` block and its output list.
- **Files modified:** `287-CAPTURE-PROTOCOL.md`.
- **Commit:** head 92d39a3b3

**2. [Rule 2 - Missing critical functionality] `census` could not evidence an absence**
- **Found during:** review after Task 2.
- **Issue:** the grouped census emitted no row for a venue or unit PROD does not hold, so Plan 04 could not cite "no Binance key" or "no EUR account", and check 2 fails a citation whose row is missing.
- **Fix:** rewrote the block over a fixed slot set with explicit zero counts, plus a `eur-any` row and two coverage witnesses.
- **Commit:** head 92d39a3b3

**3. [Rule 2 - Missing critical functionality] `curve` could silently miss a key in an exclusion list**
- **Found during:** review after Task 2.
- **Issue:** the element shape of `failing_key_exits` was only described in prose by RESEARCH. A wrong guess would resolve to no key, and the key would read as counted in the curve.
- **Fix:** read the compose source, which writes all three lists as objects carrying `api_key_id` (the shape the SQL already handles), and added an entry count per list so an unresolved id shows as a mismatch.
- **Commit:** head 92d39a3b3

### Other deviations

- The plan's `<output>` and § 4 require every commit written as `head <sha>`, while the summary template asks for full shas in `plan_head_before` and `plan_head_after`. This file follows the plan and § 4, so both are in `head <sha>` form. The labelled `head <sha>` form is the one check 7 strips before its digit-run scan, so a full sha in those two fields would have been the odd one out.
- `actuals.tokens` is written as a grouped count, per § 4's count format, so check 7's bare digit-run scan does not read it as an identifier. It is chars divided by 4 over the file (67,882 characters, about 16,970), rounded up.
- The broken-windows ledger (`.planning/WINDOWS.md`) was not appended to. The phase constraint forbids any change outside the phase directory. The one unrun item is the SQL, recorded above under "Not verified".
- STATE.md and ROADMAP.md were not touched, as instructed for this sequential run.

## Authentication Gates

None.

## Known Stubs

None. The file holds no placeholder text and no unresolved marker.

## Threat Flags

None. The plan adds tracked text only, no endpoint, auth path or schema.

## Commits

- head 13ccce1e0: Task 1, sections 1 to 5, 10 and 11
- head f30a39c40: Task 2, sections 6 to 9
- head 92d39a3b3: review fixes (marks, census, curve)

## Self-Check: PASSED

- FOUND: `287-CAPTURE-PROTOCOL.md` in the phase directory
- FOUND: head 13ccce1e0, head f30a39c40 and head 92d39a3b3 as ancestors of HEAD
- The only path changed between the plan base (head 111c72b3c) and HEAD is the protocol file, so nothing outside the phase directory changed
- No file was deleted by any commit
