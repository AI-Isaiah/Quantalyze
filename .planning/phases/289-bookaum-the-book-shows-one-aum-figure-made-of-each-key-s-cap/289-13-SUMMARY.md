---
phase: 289-bookaum-the-book-shows-one-aum-figure-made-of-each-key-s-cap
plan: 13
subsystem: My allocation Overview S2 / S3 and Profile Exchanges S9 (UI PR, HELD under P-12)
tags: [aum, not-in-aum, q1-copy, q2-backend, q4-dash, q6-copy, q7-asof, q9-s2line, membership-unknown, proof-01]
requires: [289-06, 289-07, 289-08, 289-11, 289-12]
provides:
  - "two registry entries for the departed reasons 288 had no line for (no_returns, same_account_as_connected_key_pending), founder copy verbatim"
  - "S9 ' · Balance —' for a live key a trusted ready book holds no terminal for"
  - "S2: Return YTD dash sr-only reason, the Total row's Priced through day, a muted failing-key line under a terminal holder's row"
  - "S3 under an unreadable terminal list prints what the same stored row proves out of AUM (membershipUnknownAsOf)"
affects: []
tech-stack:
  added: []
  patterns: [byte-backup neuter proof, same-row proof of no terminal]
key-files:
  modified:
    - src/lib/degrade-warnings.ts
    - src/lib/degrade-warnings.test.tsx
    - src/__tests__/degrade-warning-scan.test.ts
    - src/app/(dashboard)/allocations/components/NotInAumList.tsx
    - src/app/(dashboard)/allocations/components/NotInAumList.test.tsx
    - src/app/(dashboard)/allocations/components/AumByStrategyTable.tsx
    - src/app/(dashboard)/allocations/components/AumByStrategyTable.test.tsx
    - src/app/(dashboard)/allocations/AllocationDashboardV2.tsx
    - src/components/exchanges/AllocatorExchangeManager.tsx
    - src/components/exchanges/AllocatorExchangeManager.aum-terminal.test.tsx
key-decisions:
  - "q1-copy built as two registry entries allocation.not-in-aum.history-no-returns and allocation.not-in-aum.history-same-account-pending, rendered through DegradeLine with A-CHECK-IT; only the disconnected arm of {disconnected|deleted} is reachable (294 owns deleted), as for the other departed lines"
  - "q8-288 NOT built as the founder worded it: the shipped code prints no basis line for a basis-null BTC terminal (orchestrator amendment 2026-12-20, SF-02) and the plan's Task 3 says q8-288 is unchanged; reported, see Deviations"
  - "q9-s2line prints the registry sentence matching the exit's reason (read_incomplete or sync_failing), not read_incomplete for both"
  - "q4-dash needs no new read: every live key of an allocator or both role is in the book (one eligibility predicate in the compose), and a manager has no book"
requirements-completed: [BAUM-03, BAUM-04, BAUM-05, PROOF-01]
status: complete
commits: 3
plan_head_before: ebe1ffbc096de6ef2381f491cbc90b7c4d98ea0c
plan_head_after: 41a2a24134003275fd1c84b91ef6cd49ce49be39
actuals:
  tokens: 11900   # chars/4 over the realized code diff (47,510 chars, `git diff` excluding .planning), plan_head_before..plan_head_after
  tasks: 4
  commits: 3
completed: 2026-12-21
---

# Phase 289 Plan 13: the S2, S3 and S9 rulings applied and S3 under an unreadable terminal list narrowed Summary

The founder's q1 to q9 answers are applied where the plan says they change code, S3 prints the two departed-history lines word for word, S9 reads `Balance —` for a live key outside the book, S2 gains the ruled sr-only text, the Total's as-of day and a muted line for a failing terminal holder, and S3 no longer goes silent on keys the stored row proves are out of AUM. The UI PR is HELD under P-12: nothing is pushed, opened or merged.

## Founder rulings (verbatim)

Answer recorded 2026-12-21 via AskUserQuestion, relayed by the coordinator; the founder's reply was "Yes, all as drafted (Recommended)". Task 1 is resolved by it (a `blocking-human` checkpoint, answered, not auto-selected):

- **q1-copy**, with these two lines verbatim:
  - no_returns: "{label}: {disconnected|deleted} {day}. Its history is not included, because it has no daily returns to add." + A-CHECK-IT
  - same_account_as_connected_key_pending: "{label}: {disconnected|deleted} {day}. Its history is not included yet, while we check whether it read the same exchange account as a key you still have connected." + A-CHECK-IT
- **q2-backend** (a follow-up backend plan writes the day on a nonpositive omission; 288's no-capital line is then used verbatim)
- **q3-interim**
- **q4-dash**
- **q5-join**
- **q6-copy**, with the sr-only text: "No return to show for this year yet."
- **q7-asof**
- **q8-288**
- **q9-s2line**

Task 4 (routed from UI review round 3) needed no ruling.

## What changed

**Task 1 (decision):** resolved as above. No code.

**Task 2 (q1, q2, q3):**
- `src/lib/degrade-warnings.ts`: two entries, `allocation.not-in-aum.history-no-returns` and `allocation.not-in-aum.history-same-account-pending`, each `{label, day, verb}` through `labelSegments` and `formatCloseDay`, action `A-CHECK-IT`. The text is the founder's, byte for byte.
- `NotInAumList.tsx`: `DEPARTED_LINE` maps the two reasons to the new ids; `S3_AWAITING_RULING.departed` is now empty, `.omission` is still `["nonpositive"]` (q2-backend). The enumeration arm names exactly that. q3-interim: the precedence is unchanged.
- `degrade-warnings.test.tsx` (sample rows) and `degrade-warning-scan.test.ts` (S3 file's id list) carry the two ids.
- Tests: a copy arm (both lines plus the `A-CHECK-IT` action segment), the two old "awaiting" arms rewritten to "prints its ruled line", the enumeration arm rewritten.

**Task 3 (q4 to q8, q9):**
- q4-dash, `AllocatorExchangeManager.tsx`: a `terminalsKnown` state is set only when a trusted v2 terminal list was read for a ready book. `balanceSegment(key, terminal, offBook)` returns ` · Balance —` for a live key with no terminal then, native BTC keys included, with no basis line. A manager, a failed read, an untrusted row, a pre-289 row and the first paint (before the read lands) keep the shipped segment. No new read was needed: the compose counts every key `isLiveKey` names (`eligible_key_predicate` is the same predicate), so on Profile "a live key of an allocator or both role" is the allocation's key set, and a manager has no book.
- q5-join: unchanged (the shipped `, ` join; its arm stays).
- q6-copy, `AumByStrategyTable.tsx`: `ReturnYtdCell`'s dash carries `<span className="sr-only">No return to show for this year yet.</span>`. It is the shared cell, so the Total row's Return YTD dash carries it too.
- q7-asof: the Total row's Priced through cell prints `formatDay(aum.asOfDay)`, in the Total row's mono semibold style.
- q8-288: not changed (see Deviations, flagged for the founder).
- q9-s2line: `AumByStrategyTable` takes `failingKeyExits` (the dashboard passes the same `unnamedExits` it gives S3, nothing while rebuilding). A row whose key has a dated exit prints the shipped sentence for that exit's reason (`allocation.failing-key-read-incomplete` or `allocation.failing-key-sync-failing`) through `DegradeLine`, in a muted `text-caption text-text-muted` `<p>` under the label. An undated exit prints nothing there (it cannot hold a terminal). No new copy.

**Task 4 (R3-WR-01, SR3-M1, SR3-M2):** `NotInAumInput.membershipUnknown: boolean` is replaced by `membershipUnknownAsOf: string | null`, the curve's last day (`aum.asOfDay`) when `aum !== null && strategyRows === null`. `mayHoldTerminal(id, curveLastDay)` returns false, so the line prints, only on a proof from the same stored row:
- a `key_omissions` key or a whole-unpriced key (checked first, SR3-M1: a revoked key also in `key_omissions` prints its revoked line);
- a failing exit with `day: null`, or a dated `sync_failing` exit before the curve's last day;
- a no-capital exit before the curve's last day;
- a departed key whose `departedHistoryInclusion` decision excludes it.

Still silenced: a dated `read_incomplete` exit, an exit or no-capital exit on or after the curve's last day, a revoked or sign-in-failed key with no proof, and a departed key whose history is included.

SR3-M2 classification, line by line (`src/lib/degrade-warnings.ts` text read):
- `failing-key-sync-failing` ("... its capital is no longer counted after that day"): asserts exclusion after DAY. Printed on a same-row proof (day before the curve's last day); silenced on the last day.
- `failing-key-read-incomplete` ("... the total holds its last complete day"): does not assert exclusion, and does not contradict a Total that counts the key. It is still silenced when the key may hold a terminal, because the line sits under the "Not in AUM" heading, which would misdescribe a counted key; the plan's own arm ("a read_incomplete exit on that day does not render") fixes this. Reviewers may weigh this against SR3-M2's wording.
- `failing-key-undated`: printed (proof: no return day, so no terminal).
- departed `disconnected` ("history stays in your performance ... Reconnect it to count it again"): history is included, so the key can end on the last day and hold a terminal; the Reconnect sentence would contradict the Total. Silenced.
- departed `history-unknown`, `history-owner-excluded`, `history-same-account`, `history-no-returns`, `history-same-account-pending` ("Its history is not included ..."): the compose does not compose an excluded history, so the key has no level. Printed. This relies on the TS decision being the twin of the compose's (`departed_history_inclusion`, with the fixture parity the code names).

The unit arm (`NotInAumList.test.tsx`, formerly ~775) now names every class, the dashboard mount has six arms on the pre-289 shape (ready book, shown AUM, `keyTerminals: null`), and the "key in both `key_terminals` and an exit list renders in S2 and not in S3" arm sits in `AumByStrategyTable.test.tsx`.

## Follow-up for the phase agent to book: q2-backend

Name: a backend plan that writes the exit day on a `nonpositive` `key_omissions` entry, so S3 can use 288's no-capital line verbatim.

- Where the entry is written: `analytics-service/services/allocator_equity_compose.py` (`key_omissions`, reason `nonpositive`) and the caller in `analytics-service/services/job_worker.py` that builds `key_omissions` and `no_capital_exited_keys`. Today a `nonpositive` omission carries only `{api_key_id, reason}`; a `no_capital_exited_keys` entry carries `{api_key_id, reason, day}` and S3 already prints 288's line for it.
- Change: when the compose omits a key as `nonpositive`, write the day it first had no capital onto the entry (the field the `no_capital_exited_keys` entry already uses), as a `NoCapitalExitedKey`-shaped entry or a `day` on the omission.
- UI consumer, once that ships: `src/lib/aum-breakdown.ts` `KeyOmission` gains the day; `NotInAumList.tsx` `OMISSION_LINE.nonpositive` maps to `allocation.not-in-aum.no-capital` with the day and leaves `S3_AWAITING_RULING.omission`; the enumeration arm (`omission` equals `["nonpositive"]`) and the degrade-scan ledger change in the same PR. No UI copy is needed; no `analytics-service` file was changed here.

## PROOF-01 records

Backups: `/private/tmp/claude-501/s/545128050954/scratchpad/289-13/` (`NL.t2.tsx`, `AEM.t3.tsx`, `AUMT.t3.tsx`, `V2.t3.tsx`, `NL.t4.tsx`, `V2.t4.tsx`, and the `.orig` / `.pre` originals). Each neuter was undone with `cp` from the backup, `cmp` silent, and `restoredN` printed; the final GREEN is at the end of each group. Files named per group: `NotInAumList.tsx` (NL), `AllocatorExchangeManager.tsx` (AEM), `AumByStrategyTable.tsx` (AUMT), `AllocationDashboardV2.tsx` (V2).

### Task 2 (command: `npx vitest run 'src/app/(dashboard)/allocations/components/NotInAumList.test.tsx' --testTimeout=90000`)

- Neuter 1, `no_returns: "allocation.not-in-aum.history-no-returns",` to `no_returns: "awaiting",`:
  ```
  × q1-copy (founder 2026-12-21): no_returns and same_account_as_connected_key_pending print the ruled lines, each with A-CHECK-IT
  × test_every_reachable_reason_is_mapped_or_awaiting: only the nonpositive omission awaits (...)
  × no_returns and same_account_as_connected_key_pending: each prints its ruled line (q1-copy), never a blank
   Test Files  1 failed (1)
        Tests  3 failed | 40 passed (43)
  restored1
  ```
- Neuter 2, `same_account_as_connected_key_pending: "allocation.not-in-aum.history-same-account-pending",` to `"awaiting"`: the same three arms, `Tests  3 failed | 40 passed (43)`, `restored2`.
- GREEN with the registry and scan tests: `Test Files  3 passed (3)` / `Tests  149 passed (149)`.

### Task 3, S9 (command: `npx vitest run src/components/exchanges/AllocatorExchangeManager.aum-terminal.test.tsx --testTimeout=90000`)

- Before the change (arms written first): `× a live key absent from a trusted terminal list prints ' · Balance —' ...`, `× before the terminal read lands the row keeps the shipped figure ...`, `× a BTC key with no terminal ... reads ' · Balance —' ...`, `Tests  3 failed | 27 passed (30)`.
- Neuter 1, `balanceSegment(key, terminal, terminalsKnown && isLiveKey(key))` to `balanceSegment(key, terminal, false)`: the same three arms RED, `Tests  3 failed | 27 passed (30)`, `restored`.
- Neuter 2, `setTerminalsKnown(terminals !== null);` to `setTerminalsKnown(true);`: five arms RED (`a manager's key and a key under an unreadable or untrusted book keep the shipped segment`, `an untrustworthy row`, `a version 1 row`, `a row whose trust flag is missing`, `a row with no terminal list (a payload written before 289) reads as the shipped segment`), `Tests  5 failed | 25 passed (30)`, `restored2`.
- GREEN: `Test Files  1 passed (1)` / `Tests  30 passed (30)`.

### Task 3, S2 (command: `npx vitest run 'src/app/(dashboard)/allocations/components/AumByStrategyTable.test.tsx' --testTimeout=90000`)

- Arms written first: `Tests  7 failed | 30 passed (37)`.
- Neuter q6 (the sr-only span dropped):
  ```
  × a window holding a NaN prints a toneless dash with the ruled sr-only text (q6-copy); so does a key with no points
  × the Total row prints a dash when the glance has none
  × when every key is stale the glance's YTD TWR is a dash, and so is the Total's
   Tests  3 failed | 34 passed (37)
  restored-q6
  ```
- Neuter q7 (the Total's Priced through cell empty again): `× q7-asof: the Total row's Priced through cell prints the S1 as-of day, in the Total row's weight`, `Tests  1 failed | 36 passed (37)`, `restored-q7`.
- Neuter q9 (`failingExitLine` always null):
  ```
  × a read_incomplete exit reuses the shipped failing-key-read-incomplete sentence, muted, under that row only
  × a sync_failing exit reuses its own shipped sentence
  × the mount: a key in both key_terminals and failing_key_exits renders its row, its S2 line, and no S3 line
   Tests  3 failed | 34 passed (37)
  restored-q9
  ```
- Neuter q9 mount (the dashboard stops passing the exits; both `failingKeyExits` props neutered): `× the mount: a key in both key_terminals and failing_key_exits renders ...`, `Tests  1 failed | 36 passed (37)`, `restored-q9mount`.
- GREEN: `Test Files  1 passed (1)` / `Tests  37 passed (37)`.

### Task 4 (command: `npx vitest run 'src/app/(dashboard)/allocations/components/NotInAumList.test.tsx' --testTimeout=90000`)

- N1 (drop the dated `sync_failing` before-the-last-day proof): `× a sync_failing exit before the curve's last day prints the shipped failing-key sentence`, `× omits only the lines whose keys the stored row cannot rule out ...`, `× the day compare is on the curve's last day ...`, `Tests  3 failed | 47 passed (50)`, `restored-N1`.
- N2 (drop the `day === null` proof): `× an undated exit prints its sentence ...`, `× omits only ...`, `Tests  2 failed | 48 passed (50)`, `restored-N2`.
- N3 (drop the no-capital proof): `× omits only ...`, `Tests  1 failed | 49 passed (50)`, `restored-N3`.
- N4 (SR3-M1, status checked before `omitted`/`whole`): `× a revoked key that is also in key_omissions renders ...`, `× omits only ...`, `Tests  2 failed | 48 passed (50)`, `restored-N4`.
- N5 (SR3-M2, drop the excluded-departed proof): `× omits only ...`, `Tests  1 failed | 49 passed (50)`, `restored-N5`.
- N6 (over-proof: a dated `read_incomplete` exit proven out): `× a dated read_incomplete exit on that earlier day prints nothing ...`, `× omits only ...`, `Tests  2 failed | 48 passed (50)`, `restored-N6`.
- N7 (the dashboard never passes the curve's day): five arms RED (`a sign_in_failed key that holds a terminal gets no 'its capital is not counted' line ...`, `a key_omissions line still renders under the unreadable list ...`, `a dated read_incomplete exit ...`, `a sync_failing exit ON the curve's last day ...`, `a revoked key with no same-row proof ...`), `Tests  5 failed | 45 passed (50)`, `restored-N7`.
- N8 (the round-2 boolean interim reinstated): `× a sync_failing exit before the curve's last day ...`, `× an undated exit ...`, `× a revoked key that is also in key_omissions renders ...`, `× omits only ...`, `× the day compare ...`, `Tests  5 failed | 45 passed (50)`, `restored-N8`.
- GREEN: `Test Files  1 passed (1)` / `Tests  50 passed (50)`.

## Verification

- `npm run typecheck`: exit 0.
- `npm run lint`: exit 0 (last lines: `[check-planning-hygiene] ROADMAP-STRUCTURE (rule 6) OK`, `[check-demo-credential-digests] OK ... 0 matches.`).
- `npx vitest run 'src/app/(dashboard)/allocations' src/components/exchanges src/lib src/__tests__/degrade-warning-scan.test.ts src/__tests__/copy-census.test.ts src/__tests__/display-sign-single-source.test.ts --testTimeout=90000`: `Test Files  1 failed | 541 passed (542)`, `Tests  4 failed | 13009 passed | 52 skipped (13065)`. The one failed file is `src/lib/upstash-ratelimit.pin.test.ts` (4 arms), which no change here touches: the checkout resolves `@upstash/ratelimit` v2.0.8 while `package.json` pins `^2.2.4`. It fails the same way alone. Recorded in `deferred-items.md`.
- The plan's own verify commands (the three Task 2, Task 3 and Task 4 `vitest` lines) are subsets of that run and passed: `NotInAumList.test.tsx` 50/50, `AumByStrategyTable.test.tsx` 37/37, `src/components/exchanges` 9 files / 315 tests, `degrade-warning-scan.test.ts` and `copy-census.test.ts` green.
- Acceptance greps: `grep -a -c 'S3_AWAITING_RULING' NotInAumList.tsx` is 3 (at least 1); `grep -a -c 'readOwnKeyTerminals' AllocatorExchangeManager.tsx` is 3 (at least 2).

## Deviations from Plan

### Judgement calls and flagged items

**1. [Flag, needs a founder or orchestrator call] q8-288 is not built as the founder worded it.** The founder's q8-288 reads "a T1 BTC row (basis null) prints the muted account-equity line, per 288's table (the interim)". The shipped code (plan 289-11, orchestrator amendment 2026-12-20 SF-02) prints NO basis line for a basis-null terminal, and the plan's Task 3 says "q8-288: unchanged". The pinned arm `a BTC key whose basis is not recorded (T1 compose) keeps the shipped segment and no basis line` stays and passes. The amendment's text ("null ... reads as 'not recorded', never as account equity") contradicts the literal q8-288, so the ruling's premise ("289-11 prints the line from 288's table") no longer holds. I did not improvise: if the founder wants the line printed for a basis-null native BTC terminal, it is a one-arm change in `aumBasisLine` plus that arm, and it reverses the amendment.

**2. [Judgement] q9-s2line prints the sentence matching the exit's reason.** The ruling names `failing-key-read-incomplete`. A `sync_failing` exit dated on the curve's last day can also hold a terminal, and the read_incomplete wording ("the latest read ... came back incomplete") would be false for it, so it gets `failing-key-sync-failing`. Both are existing registry entries; no new copy.

**3. [Judgement] q6-copy's sr-only text is on every Return YTD dash**, the Total row's included (the cell is shared). The text reads slightly off when the Total's dash comes from a stale book, but the founder's ruling names "a Return YTD dash" without distinction.

**4. [Judgement] Task 4 SR3-M2.** The departed excluded-history lines print under an unknown membership (the compose does not compose an excluded history). See the classification above. The failing `read_incomplete` line stays silenced because of the "Not in AUM" heading, per the plan's explicit arm.

### Auto-fixed

None. The one test failure met while building (`Mar 15, 2027` typed with plain spaces where `formatDay` joins with U+00A0) was a typo in a new arm, fixed in place.

### Out of scope (logged)

`src/lib/upstash-ratelimit.pin.test.ts` fails in this checkout because of the installed `@upstash/ratelimit` version (see Verification); appended to `deferred-items.md`.

## Auth gates

None.

## Known Stubs

None. The `nonpositive` omission still renders no line by ruling (q2-backend); it is named in `S3_AWAITING_RULING.omission` and its enumeration arm, and the follow-up above resolves it.

## Threat Flags

None. No endpoint, auth path or schema changed; S9 reads the same three JSON paths as before.

## Self-Check: PASSED

- FOUND: `src/lib/degrade-warnings.ts`, `NotInAumList.tsx`, `AumByStrategyTable.tsx`, `AllocationDashboardV2.tsx`, `AllocatorExchangeManager.tsx` and the four test files named in key-files.
- FOUND commits: `c5c48a006`, `bb57a6ba3`, `41a2a2413` (ancestors of HEAD).
