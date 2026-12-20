---
phase: 289-bookaum-the-book-shows-one-aum-figure-made-of-each-key-s-cap
reviewed: 2026-12-20T20:08:07Z
depth: deep
files_reviewed: 13
files_reviewed_list:
  - analytics-service/services/allocator_equity_compose.py
  - analytics-service/services/allocator_equity_derive.py
  - analytics-service/services/allocator_positions.py
  - analytics-service/services/aum_basis.py
  - analytics-service/services/job_worker.py
  - analytics-service/tests/test_allocator_equity_dropped_day_pnl.py
  - analytics-service/tests/test_allocator_equity_terminals.py
  - analytics-service/tests/test_allocator_equity_writer_basis.py
  - analytics-service/tests/test_allocator_positions_non_ccxt.py
  - analytics-service/tests/test_aum_basis.py
  - analytics-service/tests/test_aum_venue_oracles.py
  - analytics-service/tests/test_derive_allocator_equity_job.py
  - analytics-service/tests/test_nav_marks_compose_roundtrip.py
findings:
  critical: 0
  warning: 2
  info: 6
  total: 8
  necessity: 0
status: issues_found
---

# Phase 289: Code Review Report (backend PR)

**Reviewed:** 2026-12-20T20:08:07Z
**Depth:** deep (cross-module trace of the derive epilogue → `key_inputs` → compose job → compose → upsert)
**Scope:** `git diff 0b67834ad..ccd23224d -- analytics-service` (the backend PR, 13 files)
**Files Reviewed:** 13
**Status:** issues_found

## Summary

No BLOCKER. I found two MEDIUM findings. Both are about the persisted contract the UI PR reads,
and neither moves a figure in this PR.

What I checked and how.

**The sum assertion cannot trip on a real book, and no terminals are written that do not sum.**
The assertion is tautological by construction:
- `last_day_levels[k]` is `contrib.iloc[-1]`, taken from the same post-`fillna` array that
  `total` sums (the `allocator_equity_curve` loop).
- `curve_rows[-1]["equity_usd"]` is `alloc.equity.iloc[-1]`, which is that `total`.
- I read the compose linearly from the assertion to `return payload`, and the job from
  `payload = _compose(` to `_upsert_curve`. After the compose returns, only `payload["inputs"]` is
  mutated, and `payload` is upserted as-is. The no-capital and share-marker re-composes call the
  same `_compose` closure.
- A unit absent from `last_day_levels` is exactly a rotated-out unit whose own last day is before
  L, and its contribution on L is 0.0.
- Every contribution is ≥ 0, because non-positive replayed levels and non-finite anchors raise
  upstream. So the gap between the pandas running sum and `fsum` is about n·ε·Σ, far inside
  `rel_tol=1e-9` / `abs_tol=1e-6`.

I traced these shapes: stale carry, classified rotation, unclassified rotation (carried and
counted), departed with end = L or end < L, `k#holeN`, stitched source (merged before the
compose), native T1, no-capital exit, failing-key exit, and the read_incomplete key that stays in
the book. Local runs:
- 1888 passed, 2 skipped across every `allocator_equity*`, `derive_allocator*`, `nav_marks*`,
  `mt5_derive*`, `derive_broker*`, `bybit_first_mark*` and `allocator_positions*` test file.
- 189/189 in the four 289 test files.

**The basis arm is right on every path.** It is read from the FINAL `_anchor_mark` in the
`job_worker.py` epilogue. `"anchor_usd":` has one `key_inputs` writer.

| Anchor path | Basis | Reading day |
|---|---|---|
| Label-day stored mark | `account_equity` | mark day |
| Stale-mark block | `account_equity` | older mark day |
| Live read, Bybit | `wallet_only` (`fetch_bybit_stable_wallet_with_status`) | label day |
| Live read, Binance | `wallet_only` (`fetch_usdt_balance_with_status`) | label day |
| Live read, OKX | `account_equity` (`totalEq`, including the unit-switch path) | label day |
| Live read, MT5 | `account_equity` (`account_info().equity`) | label day |
| Native live-priced | `account_equity` | realized terminal day |
| Native-unit or native-unpriced (null anchor) | no pair | – |
| Deribit / sFOX | no pair | – |

`realized_terminal_day` (`.date().isoformat()`) and `StoredMark.mark_day` (`str(date)`) both
survive `_strict_iso_day`.

**Additive, so no displayed figure moves.**
- `_stable()` sets the new fields aside, and the pre-289 stitched sha still matches.
- `key_inputs` gains only the pair. Its other reader, `mt5_parity`, reads fields by name.
- The MT5 `raw_payload` gains `credit`. Its only Python reader (spot rows, `price_gap`) skips
  account rows. `src/` names `raw_payload` only in `database.types.ts`.
- No migration has a CHECK or trigger on `allocator_equity_derived.payload` or holdings
  `raw_payload`.
- `.strict()` zod schemas exist only for compute-jobs and tick.
- `AllocatorEquity.last_day_levels` is defaulted.

**Credit.** `mt5_client._materialize` passes every `account_info` field through. An absent,
malformed or non-finite value is stored as `None`, never 0.0. Nothing reads it (N4-D gate).

**No USD in logs or raise strings.** The new raise carries counts only. The new warning carries a
count and the allocator id.

**mypy strict.** The CI command passes: `Success: no issues found in 154 source files`.

**Parallel phases.** At HEAD `e6bfe83a2` (after the v0.133.162.7 merge),
`git diff origin/main..HEAD -- analytics-service/services` equals the reviewed diff apart from hunk
offsets. No Phase 300 hunk is edited. `exchange.py`, `equity_reconstruction.py` and `nav_marks.py`
are untouched.

**BAUM-02 oracles can fail.** I read all 598 lines. Nothing patches `fetch_account_equity_and_upnl_usd`,
the Bybit marked-equity read or the MT5 `account_info`. The facts are planted in the fake venue
answers. I ran two neuters myself, on a scratch copy of `analytics-service/` (repo source
untouched):
1. OKX `raw_eq = row.get("notionalUsd") or row.get("totalEq")` turned 4 arms RED (oracle A[okx],
   oracle B[okx], empty[okx], key-order): `4 failed, 9 passed`.
2. Bybit's live arm flipped to `account_equity` turned 6 arms RED in `test_aum_basis.py`,
   including `test_basis_table[bybit-live]` and `test_basis_through_the_derive[bybit-live]`.

**Necessity.** I assessed it and filed nothing.
- The compose's re-validation of `aum_basis_by_key` guards a public pure function that tests call
  with caller-built maps, the same caller-contract pattern as `failing_key_exit_by_key`. That is not
  provably impossible.
- The tautological sum assertion is required by CONTEXT (see IN-02).

**Read depth.** `test_aum_basis.py` and `test_allocator_positions_non_ccxt.py` were read by test
inventory and run, and `test_aum_basis.py` was also neutered. I did not read them line by line.

## Narrative Findings (AI reviewer)

## Warnings

### WR-01: `failing_key_exits` and `no_capital_exited_keys` can name a key that also holds a terminal, so the planned S3 "Not in AUM" would list a counted key

**File:** `analytics-service/services/allocator_equity_compose.py:1221-1251` (the lists and `already_named`); producer `analytics-service/services/job_worker.py:22168-22174` (HEAD `e6bfe83a2`)

**Issue:** The job handles a MARKED (`read_incomplete`) counted key whose last return day reaches
the book's last day like this: `failing_key_exit_by_key[_member_id] = (_member_reason,
_book_last_day)`, with no `departed_end_by_key` entry. The job's comment says the key "stays in and
is named with that day". `no_capital_exited_keys` is filtered only by `departed_present`, so a
no-capital exit whose end day is L also holds a terminal.

Proven with `compose_allocator_equity` directly (scratch script, flat 5-day keys):
```
read_incomplete@L terminals: ['A', 'B'] failing_key_exits: [{'api_key_id': 'B', 'reason': 'read_incomplete', 'day': '2026-06-10'}]
no_capital@L terminals: [('A', 100000.0), ('B', 600.0)] no_capital_exited_keys: [{'api_key_id': 'B', 'reason': 'nonpositive', 'day': '2026-06-10'}]
```

`failing_key_exits` is never a degrade reason, so the first case is a READY, trustworthy book. The
new docstring says "each key left out of AUM is named in exactly one list", which is true only of
`key_omissions`. 289-08-PLAN builds S3 ("Not in AUM") from `no_capital_exited_keys` and moves the
three failing-key entries into S3, and it never intersects them with `key_terminals`. 289-13-PLAN
q4-dash treats a key in `failing_key_exits` as having no terminal. The UI PR as planned would show
one key twice: in S2 with its level counted in AUM, and in S3 as not counted.

This PR moves no figure, but it is where the contract is defined and pinned. No existing arm covers
the co-occurrence. `test_key_omissions_never_repeats_a_named_list` is about `key_omissions` only,
and the `_failing_key_exit` shape exits on day 3 of 5.

**Fix:** Keep the existing lists byte-unchanged (freeze), and make the contract explicit:
```python
# compose docstring, key_omissions paragraph: replace "so each key left out of AUM is named in
# exactly one list" with:
#   ``key_omissions`` never names a terminal holder. ``failing_key_exits`` (a marked key that
#   reaches the curve's last day stays in the book) and ``no_capital_exited_keys`` (exit day ==
#   the curve's last day) CAN name a key that also holds a terminal; a reader treats
#   ``key_terminals`` membership as "in AUM" and shows no S3 line for such a key.
```
Then:
- Add an arm to `test_allocator_equity_terminals.py` that composes the two shapes above and asserts
  the key is in BOTH `key_terminals` and the exit list, which pins the co-occurrence.
- Amend 289-08-PLAN (S3) and 289-13-PLAN (q4-dash) to exclude terminal holders before rendering.

### WR-02: A departed key's terminal reads basis `null` although its stored row carries the pair (BAUM-05 gap)

**File:** `analytics-service/services/job_worker.py:21444-21462` (departed branch, HEAD `e6bfe83a2`; the pair is read only in the counted branch at `:21563-21572`)

**Issue:** Ruling (f) gives a departed key whose end day equals the curve's last day a terminal in
S2. A post-289 derive wrote that key's `key_inputs` row while the key was live, so the row carries
`aum_basis` and `aum_reading_day`. The departed branch reads `anchor_usd`, `realized_terminal`,
writer basis and the rest, but never calls `read_aum_basis`. The terminal is therefore written with
`basis: null, reading_day: null`, which the UI renders as "not recorded" on a key counted in AUM.

CONTEXT says a null lasts "until that key's next derive writes its key_inputs", but a departed key
never derives again. The null therefore stands for as long as L equals the departed key's end day,
until a remaining key's series moves L forward. The anchor the compose uses is that same row's
`anchor_usd`, so the stored pair describes the level the terminal carries.

289-02-SUMMARY finding 1 records this. It was neither fixed nor routed, and no arm covers it. The
`departed_end_is_the_last_day` shape asserts `basis is None` only because the pure compose is
called with no map.

**Fix:** Mirror the counted branch beside `read_realized_terminal(departed_payload)`:
```python
                    _departed_aum = read_aum_basis(departed_payload)
                    if _departed_aum is not None:
                        aum_basis_by_key[api_key_id] = _departed_aum
                    elif (
                        departed_payload.get("aum_basis") is not None
                        or departed_payload.get("aum_reading_day") is not None
                    ):
                        aum_basis_malformed += 1
```
Add a job-level arm: a departed key with end == L and a stored pair produces a terminal whose
`basis` is not null.

## Info

### IN-01: A `k#holeN` terminal carries the key's live-anchor basis though its level is the stored segment terminal
**File:** `analytics-service/services/allocator_equity_compose.py:1136-1152`. This happens only when the key's last segment has no return rows (it is skipped) and `hi` is the union's last day. The basis and day then describe `anchor_usd`, not `segment_terminals[hi]`. It is rare. A possible fix is to null the basis when the owner's terminal unit is a `#hole` unit.

### IN-02: The sum assertion is a refactor canary, not a defect detector
**File:** `analytics-service/services/allocator_equity_compose.py:1153-1163`. Terminals and the curve come from the same `contrib` arrays, so the assertion cannot see a wrong key set. The arms that bite are the hand-written id sets in `test_terminals_sum_to_curve_last` (N1-B) and the BAUM-02 oracles. CONTEXT requires the assertion, so this is not filed as necessity.

### IN-03: Keys left out of AUM that no list names (BAUM-03 prohibition, recorded in 289-01-SUMMARY finding 1)
**File:** `analytics-service/services/allocator_equity_compose.py:1246-1253`. These are:
- a no-capital candidate that falls back inside the compose
- a legacy null-anchor row with no token
- an anchored key with no returns
- a departed key dropped for having no level on or before its end day
- `excluded_shared` source keys

Each of the first four makes the book DROPPED_KEY, which blocks it, so the gap does not surface on a ready book. It is booked in the SUMMARY, not routed.

### IN-04: `KEY_OMISSION_REASONS` is not pinned to the epilogue's `_anchor_null_reason` ladder
**File:** `analytics-service/services/allocator_equity_compose.py:96-106`. A token added at `job_worker.py:13377-13395` would be dropped from `key_omissions` silently. No test asserts the two sets are equal.

### IN-05: `assert unit_equity is not None` is on a production path
**File:** `analytics-service/services/allocator_equity_compose.py:1141`. It is stripped under `-O`. It holds by construction and matches the module's existing `assert equity is not None` idiom.

### IN-06: The live-read reading day is the label day, not the day the read happened
**File:** `analytics-service/services/aum_basis.py:87-88`. `mark_day_for(_mark_read_at)` is the day before the read. That fits the curve's L, but the copy "could not be read on {day}" then names the day before the actual read. This is copy semantics for the UI PR to confirm against 288 §S2/§S9.

---

_Reviewed: 2026-12-20T20:08:07Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: deep_

## Silent-failure hunter (round 1, 2026-12-20) — MEDIUM findings

**SF-01 (MEDIUM). A key can be left out of AUM with no name anywhere (BAUM-03).** `allocator_equity_compose.py` `already_named` / `omission_reasons` (built only from `anchors_by_key[k] is None`) and `unit_anchors[owner] = None`. (1) A no-capital candidate whose replay refuses it falls back to NO_ANCHOR + DROPPED_KEY while `anchors_by_key[k]` stays non-None, so `key_omissions` skips it; on the stored-inputs re-compose the same key IS named, so the two paths disagree, and `_nc_without_run_stamps` now pops `key_omissions`, so no test pins the gap. (2) A funded key with an anchor but no return series (`anchored_without_returns`): `compose_allocator_equity({"A": flat}, {"A": []}, {"A": 1e5, "IDLE": 5e4}, {})` gives `key_terminals` A only, no `key_omissions`, `is_trustworthy=False`, reasons `d3_missing_series, dropped_key`. DROPPED_KEY is blocking, so no ready book shows it; the UI PR must gate S1/S2/S3 on `is_trustworthy`, never on `key_terminals` being present.

**SF-02 (MEDIUM). An OKX key whose NAV mark was refused for options is still labelled `account_equity`.** `aum_basis.py` `_BASIS_BY_VENUE["okx"]` and the epilogue call in `job_worker.py`. `read_okx_option_exposure` (`equity_reconstruction.py`) records that OKX does not document whether `totalEq` carries option value, and D-19 refuses the mark (`option_value_unverified` / `option_value_unreadable`). With no stored mark, the live `totalEq` anchor is then named "balance plus open profit and loss", a stronger claim than what was read. The row already carries `nav_mark_refusal`. Fix: on the OKX live arm, write no pair when the mark refusal is in {`option_value_unverified`, `option_value_unreadable`}.

**SF-03 (MEDIUM). A known venue with an unknown reading day silently drops the wallet-only label.** `aum_basis_fields` returns `{}` with no log when the anchor is non-null and the venue is in the table but `live_read_at is None` or a native key's `realized_terminal_day` is absent. A Bybit/Binance wallet-only key would then read "not recorded" instead of its caveat, and nothing alerts. Fix: a counts-only warning in the epilogue for that case (venue in table, anchor non-null, result empty).
