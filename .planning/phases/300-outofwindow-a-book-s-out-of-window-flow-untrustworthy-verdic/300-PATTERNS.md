# Phase 300: OUTOFWINDOW - Pattern Map

**Mapped:** 2026-12-20
**Scope (binding, 300-CONTEXT.md "Scope after research"):** ONLY the Bybit pre-mark freeze in the derive. The anchor widening (stable-only to all-asset, RESEARCH Pattern 1, gates 1 and 5, `services/exchange.py`, the three pin flips) is OUT of scope and routed to Phase 301. `nav_marks_apply.py` is a read reference only.
**Line anchors:** measured at worktree HEAD `06f30ed77`. RESEARCH cites `6da6a2eb4`; do not carry its numbers over. Cite by symbol; the line is there so a claim can be re-read.
**Files analyzed:** 2 (1 modified, 1 new) plus 1 read-only reference
**Analogs found:** 2 / 2 (core edit has an in-repo precedent for the exact shape)
**Tracked-source gate:** every path below was checked with `git ls-files` (all tracked). All paths are repo-relative.

## File Classification

| New/Modified File | Role | Data Flow | Closest Analog | Match Quality |
|-------------------|------|-----------|----------------|---------------|
| `analytics-service/services/job_worker.py` (modify: Bybit-gated block before the ccxt combine at `:12285`; shared by key mode and strategy mode) | service (derive worker) | batch / transform (records + funding + flows -> NAV roll -> daily returns) | `analytics-service/services/unit_switch_series.py` `:388-426` (the "early run": combine bounded at the first mark, on that mark's own wallet, rule-10 placed flow) | exact for the core transform; role-match for placement (it is a module-level helper there, an in-function block here) |
| `analytics-service/services/job_worker.py` (read-before-combine of marks, Bybit-gated) | service | request-response (DB read) | `job_worker.py` `:11803-11822` (Binance `_clip_marks = await db_execute(lambda: read_key_marks(...))` before the combine) | exact |
| `analytics-service/services/job_worker.py` (optional pure helper, planner discretion) | utility | transform | `job_worker.py` `_drop_binance_flows_before_the_series` `:6715-6757` and `_binance_series_clip_day` `:6646-6676` | role-match (day-clip helpers with counts-and-ISO-day-only logs; do NOT copy its in-place filtering of `instants`, see "Must not") |
| `analytics-service/tests/test_bybit_first_mark_freeze.py` (new) | test | request-response (real derive over in-memory DB) | `analytics-service/tests/test_okx_reach_guard.py::_derive_with_real_combine` `:179-263` + `analytics-service/tests/test_nav_marks_compose_roundtrip.py::derive_key_ccxt` `:169-228` + `compose_curve`/`assert_trustworthy` | role-match (no existing real-combine + Bybit + stored-marks + both-modes harness; the new file composes two) |
| `analytics-service/services/nav_marks_apply.py` (read only) | utility (pure) | transform | n/a | read reference: rule 3 `:19-40`, rule 10 `:71-86`, `placed_flow_instants` `:292-304`, `apply_marks` `:403-413`, base `:486-511` |
| `analytics-service/services/allocator_equity_derive.py` (read only, NOT edited) | utility (pure) | transform | n/a | the rule under test: `replay_key_equity` `:1443`, count `:1675-1699`, reason `:1872-1874` |

Touch list is exactly: `job_worker.py` (one Bybit-gated block) and the new test file. Do not touch `exchange.py`, `nav_twr.py`, `transforms.py`, `broker_dailies.py`, `allocator_equity_derive.py`, `nav_marks_apply.py`, or the existing `test_allocator_equity_inception.py` pins.

## Insertion points in `analytics-service/services/job_worker.py` (HEAD `06f30ed77`)

`run_derive_broker_dailies_job` (def `:7274`) serves BOTH modes in one body: `is_key_mode = bool(job.get("api_key_id"))` (`:7309`) is a flag, not a fork. The ccxt branch (`else:` at `:11380`) and the single combine call are shared. **There is exactly one combine call for key mode AND strategy mode; one edit covers both.**

| What | Where (symbol, line) | Note |
|------|---------------------|------|
| Function-local imports of `combine_realized_and_funding`, `fetch_account_equity_and_upnl_usd` | `:7466`, `:7475` | The test patches `services.broker_dailies.combine_realized_and_funding` and `services.exchange.fetch_account_equity_and_upnl_usd` (late-bound). Any new import the block needs must also be function-local or module-level consistent with these |
| Live anchor read (`equity, balance_error, open_unrealized_usd, upnl_unreadable`) | `:11399-11405` | Stays untouched. `equity` is read AFTER the combine at `:12348`, `:12446-12453`, and for the key_inputs anchor `:13171-13236` |
| Early mark write (`_write_nav_mark_for_this_derive()`, `_nav_mark_written_early = True`) | `:11439-11440` (def at `:8634`) | The Bybit marks read for the freeze must come AFTER this, so a mark written this derive is seen. Shared-tail write for non-ccxt venues at `:11910` |
| Bybit flows (`fetch_bybit_unified_flows`) | `:11700-11736` | Bybit-only branch of the flow block |
| `external_flows = ccxt_rows_to_dated_flows(..., instants=_event_flow_instants)` | `:11873-11878` (`_event_flow_instants` declared `:8568`) | Fills the instants list the freeze needs for rule 10 |
| Exchange closed (`finally: aclose_exchange`) | `:11895-11899` | The freeze makes NO venue call, so running after the close is correct |
| `if venue not in _NATIVE_RETURNS_VENUES:` (ccxt path only) | `:11924` | Deribit, sFOX, MT5 never reach the combine, hence never the freeze |
| Binance flow clip (analog for "read marks before combine") | `:12207-12219` | Binance-only |
| `try:` -> OKX unit-switch arm -> `else:` | `:12221`, `:12222-12276`, `:12277` | Put the freeze in the `else:` arm only, so the OKX switched arm is untouched |
| **THE COMBINE CALL** | `:12285-12300` | `account_balance=equity`, `balance_error=balance_error`, `external_flows=external_flows`, `open_unrealized_usd=open_unrealized_usd`, `full_history=_ccxt_full_history_verdict(venue, realized, funding, _now_utc)`. **Insertion point A:** immediately before `:12285`, a `venue == "bybit"` block that reads the key's stored marks, takes the first mark, and builds the frozen inputs. **Insertion point B:** the call itself takes the frozen `account_balance` / `realized` / `funding` / `external_flows` (and `balance_error=False`, see "Planner decisions") when the freeze applies, else today's arguments unchanged |
| Post-combine consumers that must keep the LIVE values | unreadable flag `:12347-12350`; DQ-02 terminus `:12363-12421` (reads `external_flows`); R2-WR-02 realized terminal `:12441-12466` (reads `equity`, no-op for Bybit: wedge is 0.0); marks seam | Proof that the freeze must use new local names and never rebind `equity`, `external_flows`, `realized`, `funding`, `_event_flow_instants` |
| Marks seam header; the apply's own marks read | `:12468`; `_stored_marks` assigned `:12496-12502` | AFTER the combine. `_stored_marks` is a local of the outer function assigned at `:12496`, so reading that name before the combine would be `UnboundLocalError`; use a distinct name for the early read |
| `_marks_to_apply` -> `_marks_in = _marks_in_series_unit(...)` | `:12521`, `:12538`, `:12548` (helper `:704-731`) | For Bybit `series_unit` is None so every mark is `AppliedMark(day, nav_usd, open_pnl_usd, read_at)`; the first element is what the freeze needs |
| Apply flows for Bybit: final `else:` (also OKX, Binance) | `:12738` -> `:12764-12769` | `_apply_flows` from the FULL `external_flows`, `_apply_instants = _event_flow_instants`, `_apply_writer_terminal = None`, `roll_basis="returns"` |
| `apply_marks(...)` | `:12794-12803` | Module-level import (`:316`), patch target `services.job_worker.apply_marks` |
| Key-mode epilogue (flow moves, `held_out_flow_days`, terminal := last mark) | `:12902-12994` | Reads FULL `external_flows`; confirms it must stay unrebound |

### Key-mode vs strategy-mode branches that take the same change

| Branch | Takes the change? | Evidence |
|--------|------------------|----------|
| Single-key derive, `is_key_mode == True` | YES, same block | one combine at `:12285`; the mode flag only gates key-naming refusals (`:11722`, `:11614`, `:11639`) and the key-mode epilogue (`:12902`) |
| Strategy-mode derive (`strategy_id` job) | YES, same block | same call; `_exchange_preflight` vs `_allocator_key_preflight` is the only difference (`:7313-7316`) |
| Bybit marks apply, key mode | takes the final `else:` `:12764-12769`; **not** the `WRITER_BASIS_VENUES` arm `:12568` (that set is `{"deribit","mt5"}`, `:501`) | |
| Bybit marks apply, strategy mode | same `else:` `:12764-12769`; **not** `_returns_are_allocated` (`:8458`, Deribit only) | |
| Composite member `_reconstruct_ccxt_member` (def `:16439`; equity read `:16491`; combine `:16651-16665` via `asyncio.to_thread`; marks apply `:16716-16734`, `_ccxt_apply_inputs` `:16723-16732`) | **Same shape, NOT in this phase.** CONTEXT scopes key and strategy mode only. List it in the SUMMARY/handback as "same live anchor, same wallet-base apply, not changed here" and book it deliberately if a stitched strategy has a Bybit member with stored marks (RESEARCH Open Question 4; blast radius measured by the phase agent: one Bybit key has marks, backing one strategy). Do not silently include or omit |
| OKX / Binance (same ccxt branch, same `else:` apply arm) | MUST NOT change (gate on `venue == "bybit"`) | spy test, below |
| Deribit / sFOX / MT5 | structurally unreachable (combine skipped at `:11924`) | spy is on `apply_marks` only |

## Pattern Assignments

### `analytics-service/services/job_worker.py` (service, batch/transform) - the freeze block

**Analog:** `analytics-service/services/unit_switch_series.py` `:388-426` (the OKX "early run"). It is the existing statement of "bound the combine at the first stored mark S, anchor it on that mark's own wallet, and count a rule-10 flow ON S".

**Core pattern to copy** (`unit_switch_series.py:393-426`):
```python
if first_mark is not None:
    # R2-02: the days through the earliest mark, rolled back from that mark's own level.
    early_pnl = {d: v for d, v in usd_pnl.items() if d <= first_mark}
    early_pnl.setdefault(first_mark, 0.0)
    early_funding = [
        r for r in funding_usd_side if (_funding_iso_day(r.get("timestamp")) or "") <= first_mark
    ]
    early_flows = [f for f in flows_usd_side if str(f[0])[:10] <= first_mark]
    # R3-05: rule 10 moves a flow dated ``first_mark + 1`` and made at or before the mark's
    # read INTO the mark ... The one statement of the rule is shared with ``apply_marks``
    placed = placed_flow_instants(
        flow_instants,
        date.fromisoformat(first_mark),
        (usd_marks_read_at or {}).get(first_mark),
    )
    moved_in = sum(
        float(fi.amount if fi.amount_prior_day is None else fi.amount_prior_day)
        for fi in placed
    )
    if moved_in != 0.0:
        early_flows.append(ExternalFlow(first_mark, moved_in))
    early, _early_meta = combine_realized_and_funding(
        _daily_records(early_pnl),
        early_funding,
        account_balance=float((usd_marks or {})[first_mark]),
        external_flows=early_flows,
        open_unrealized_usd=0.0,
        full_history=usd_full_history,
    )
```
Imports it relies on (`unit_switch_series.py:50-54`): `from services.broker_dailies import _funding_iso_day, combine_realized_and_funding`, `from services.external_flows import ExternalFlow, FlowInstant`, `from services.nav_marks_apply import placed_flow_instants`. `job_worker.py` already imports `FlowInstant` (`:308`) and `AppliedMark` / `apply_marks` (`:311-317`) but NOT `placed_flow_instants` or `ExternalFlow` at module level (the derive imports `ExternalFlow` function-locally at `:12929`); add `placed_flow_instants` to the `services.nav_marks_apply` import block at `:311-317`.

**How the Bybit version differs (what to adapt):**
- The wallet base is the first mark's `nav_usd - open_pnl_usd` (the mark's realized wallet; this is `AppliedMark.nav - AppliedMark.open_pnl` for `_marks_in[0]`, the quantity `apply_marks` rule 3 reads at `nav_marks_apply.py:497`), not `usd_marks[first_mark]` (which in the OKX builder is already a wallet).
- The cut keeps day `<= S` INCLUSIVE: `apply_marks` reads `r_S` from the input (`nav_marks_apply.py:502`, `dict(in_days).get(start, 0.0)`), so the chain MUST contain day S. Realized records are cut by `str(rec["timestamp"])[:10] <= S` (the same day key used at `job_worker.py:11555`); funding by `_funding_iso_day(row.get("timestamp")) or ""` `<= S` as above; flows by `str(f[0])[:10] <= S` as above.
- The moved-in flow: `placed_flow_instants(_event_flow_instants, date.fromisoformat(S), first_mark.read_at)`; value `fi.amount if fi.amount_prior_day is None else fi.amount_prior_day`; appended as `ExternalFlow(S, moved_in)`. `nav_twr._flows_to_daily_usd` sums same-day flows (`nav_twr.py:417-427`), so appending beside an existing day-S flow is correct. This is what makes the frozen chain's `NAV(S-1)` equal `apply_marks`' `L(S-1) = (w_S - F_S^placed) / (1 + r_S)` exactly (rule 3 and rule 10, `nav_marks_apply.py:19-40`, `:71-86`, `:459-476`). Without it, a flow dated S+1 made before the read is in `w_S` but not in the chain, and the seam row moves.
- The marks read: copy the Binance shape (`job_worker.py:11810-11813`):
```python
_clip_marks = await db_execute(
    lambda: read_key_marks(ctx.supabase, ctx.key_row["id"])
)
_binance_first_mark_day = min(
    (_mk.mark_day for _mk in _clip_marks), default=None
)
```
  Use a NEW local name (not `_stored_marks`, not `_clip_marks`), gate on `venue == "bybit"`, and convert with `_marks_in_series_unit(<marks>, None)` (`:704`) so the first mark arrives as `AppliedMark(day, nav, open_pnl, read_at)`. Placement: after the early mark write (`:11439`) and before the combine (`:12285`), inside the `else:` arm at `:12277` (the OKX switched arm `:12222-12276` is untouched).
- With no stored mark the block does nothing and the call is argument-identical to today (control arm in the test).

**Alternative shape for the helper (planner discretion):** keep the cut/placement in a small module-level pure function beside the Binance clip pair (`job_worker.py:6646-6757`), which gives the same two benefits that pair has: a unit-testable seam and log lines carrying counts and an ISO day only (`logger.info("... (rows=%d clip_day=%s)", ...)`, `:6708-6711`, T-73-02: no amounts, no ids). If used, the function returns NEW lists and does not mutate its inputs.

**Must not (each one breaks a later reader):**
1. Do not rebind `equity`, `external_flows`, `realized`, `funding`, `balance_error` or `_event_flow_instants`. All are read after the combine: `equity` at `:12348`, `:12446-12453`, `:13171-13236`; `external_flows` at `:12411` (DQ-02 evidence), `:12765-12769` (apply flows), `:12945-12968` (key-mode epilogue), the stored `flows` payload; `_event_flow_instants` at `:12769` (apply). The marks write already used `equity` as `usdt_wallet_usd` (`:8682`), which is the D-04 wallet-basis check. Pass frozen values to the combine only, through fresh local names.
2. Do not copy the Binance clip's IN-PLACE filtering of `instants` (`_drop_binance_flows_before_the_series`, `instants[:] = kept_instants`, `job_worker.py:6751`). The apply needs the FULL instant list: a flow dated S+1 must still be placed by `apply_marks` itself (`:12769`).
3. Do not re-implement rule 10. Use `placed_flow_instants` (the shared statement, `nav_marks_apply.py:292-304`).
4. Do not cut at `S-1` (drops `r_S`, the seam row's denominator, `nav_marks_apply.py:500-506`).
5. No logging of amounts, keys, days beyond an ISO clip day, or the wallet (T-73-02).
6. mypy strict runs over `services/` (CI "Type gate"); the block must type-check (`float | None` narrowing for `equity`, `list[ExternalFlow]`).

**Planner decisions to state in the plan (the code does not settle them):**
- `balance_error` / `equity` is None / dust on the live read with stored marks present: the unfrozen path falls to heuristic capital; the frozen chain does not need the live read at all. Precedent: the apply already ignores a bad live read once marks exist (`job_worker.py:13197-13201` comment "A stored-mark anchor skips the read-failure arms"; pin `analytics-service/tests/test_nav_marks_derive_apply.py::test_an_unusable_live_read_does_not_fail_a_strategy_with_stored_marks` `:1269-1293`, ids `dust-equity`, `balance-error`). Recommend: frozen call passes `balance_error=False` and the mark's wallet; say so in the plan.
- `open_unrealized_usd`: structural 0.0 for Bybit (`:11400-11405` comment), pass it unchanged.
- First-mark wallet non-positive or dust: `apply_marks` rule 4 (`nav_marks_apply.py:41-46`) leaves S with no base. The frozen combine gets a non-positive `account_balance`; fall back to the live arguments in that case rather than invent a base (never substitute, per RESEARCH "Don't Hand-Roll").
- Composite member site (`:16651`): same shape, out of scope here, recorded.

---

### `analytics-service/tests/test_bybit_first_mark_freeze.py` (test, request-response over the real derive)

No existing harness has real combine + Bybit + stored marks + both modes. Compose it from these four, copying excerpts as listed. **Every arm needs a fixture where live wallet != first-mark wallet and realized records exist AFTER S; every existing Bybit-with-marks fixture has live wallet == first mark's wallet (`equity=1000.0`, `open_pnl = nav - 1000.0`), so they stay green with or without the gate and a gate built on them cannot fail.**

**A. Real combine behind a spy** (the "mocked combine makes a csv equality assert vacuous" guard). `analytics-service/tests/test_derive_broker_dailies_dualmode.py::_ccxt_key_derive_with_real_combine` `:2073-2082` and `:2145`:
```python
real_combine = _bd.combine_realized_and_funding
seen: dict[str, object] = {}

def _spy(*args: object, **kwargs: object) -> tuple[pd.Series, dict]:
    returns, meta = real_combine(*args, **kwargs)  # type: ignore[arg-type]
    seen["full_history"] = kwargs.get("full_history", "ABSENT")
    seen["external_flows"] = list(kwargs.get("external_flows") or [])
    ...
    return returns, meta
...
patch("services.broker_dailies.combine_realized_and_funding", new=_spy),
```
Do NOT start from `_derive` in `tests/test_nav_marks_l4_read.py:214-274`: it patches the combine with `MagicMock(return_value=(_returns(2), ...))` (`:245`, `:263`), so the csv rows are the mock's whatever the derive passes. It is the right base only for the argument-identity arms, via its `extra_patches` hook (the swap-in pattern at `test_nav_marks_l4_read.py:800-805`, `patch("services.exchange.fetch_account_equity_and_upnl_usd", new=spy)`).

**B. Stateful marks + csv, strategy mode and key mode.** `analytics-service/tests/test_okx_reach_guard.py::_derive_with_real_combine` `:179-263` (strategy mode; real combine; `stored_marks=True` lets the derive read marks seeded in the DB; ends with `run_derive_broker_dailies_job({"id": "j", "kind": "derive_broker_dailies", "strategy_id": STRATEGY})`) and `analytics-service/tests/test_nav_marks_compose_roundtrip.py::derive_key_ccxt` `:169-228` (key mode; `route_key_csv(route_marks(ctx, db), db)` `:186`; `{"api_key_id": KEY}`). Copy the patch list and parametrize `key_mode` (`ids=["key-mode","strategy-mode"]` as at `test_nav_marks_l4_read.py:308`). Imports and setup to copy:
```python
from tests.test_nav_marks_derive_apply import STRATEGY, StrategyDb, seed_mark, at_0010, series  # strategy csv + marks
from tests.test_nav_marks_compose_roundtrip import KeyDb, route_key_csv, compose_curve, assert_trustworthy  # key csv + compose
from tests.test_nav_marks_writer import (  # noqa: F401  (autouse: re-binds the real writer)
    FakeDb, _real_marks_writer, route_marks,
)
```
`_real_marks_writer` MUST be imported (conftest stands in a first-writer-wins writer; this fixture re-binds the real one: `test_nav_marks_writer.py:38-44`). Seed the derive's own label-day mark yourself (module docstring `test_nav_marks_derive_apply.py:18-20`: "the first writer wins, so the seeded NAV, not the derive's read, is the stored one"), else the derive attempts its own Bybit mark read against an `AsyncMock` exchange. `seed_mark(db, day, nav, key=KEY, open_pnl=..., venue="bybit")` (`test_nav_marks_derive_apply.py:166-184`) stores `marked_at` at 00:10Z of the next day, which is also the instant the flow-placement arms compare against.

**C. Wall clock pinned off** (so no window depends on the date the test runs; RESEARCH Pitfall 6, CONTEXT "gate must not pass by accident"). `derive_key_ccxt` `:221-225`:
```python
patch("services.nav_twr.flow_coverage_terminus_day", new=MagicMock(return_value=None)),
```
One patch pins the retention terminus AND `_ccxt_full_history_verdict` (`ccxt_history_reaches_inception` calls the same module global, `nav_twr.py:1349-1354`), so Bybit reads `full_history=True`, as in production. Use fixed ISO dates; the derive clock is `patch("services.job_worker._utc_now", ...)` + `at_0010(day)`. The derive's `_now_utc = datetime.now(...)` at `:11668` feeds only the (mocked) flow fetch bounds.

**D. Realistic Bybit flows through the real converter, with real instants.** `_unified_transfer_in` `test_derive_broker_dailies_dualmode.py:3539-3554` (int-ms `timestamp`, `type: "deposit"`, `currency: "USDT"`, `amount`); the real `ccxt_rows_to_dated_flows` fills `_event_flow_instants` (`:11873-11878`). Feed them via `patch("services.job_worker.fetch_bybit_unified_flows", new=AsyncMock(return_value=(deposits, withdrawals)))`. The harness above `_ccxt_key_derive_with_real_combine` does exactly this through its `unified=` parameter (`:2119-2123`). Its helper uses `days_before_now`; write a fixed-date variant (`int(datetime(2026, 3, 7, 0, 5, tzinfo=timezone.utc).timestamp()*1000)` style as in `test_nav_marks_derive_apply.py:577`). Flow-on-S and flow-on-S+1 arms: a deposit dated S+1 made at 00:05Z (before the read at 00:10Z, placed into S) and at 00:15Z (after, stays on S+1), the pair at `test_nav_marks_derive_apply.py:561-586` is the literal shape to copy (oracle arithmetic written beside it, never read back from the code).

#### Gates (PROOF-01: each must be able to go RED), with the shape of each assertion

1. **Freeze invariance (the gate that fails under "live anchor")**, parametrized `key-mode` / `strategy-mode` and live wallet at `0.7x / 1.0x / 1.3x` of the first mark's wallet plus a "conversion" case (live wallet far below the mark's, records after S): the csv rows dated `<= S` (seam row S included) are IDENTICAL across all runs. Shape to copy from `test_first_marked_day_is_booked_once_across_derives` (`test_nav_marks_derive_apply.py:1240-1266`), which does this with a MOCKED combine (so it cannot see the defect); the new test is the real-combine twin. Also assert the pre-mark rows equal an independent oracle built FORWARD in exact arithmetic (the `_exact_book` idiom, `test_allocator_equity_inception.py:78-97`, `Fraction`), never the code under test. Control arm: same fixture, `venue="okx"`, the rows DO move with the live wallet (proves the fixture discriminates). **Neuter:** make the Bybit gate false. **Expected RED:** the `conversion` / `0.7x` arms first.
2. **Verdict**, no `out_of_window_flow` and the seam row is the frozen value: build the shape of the PROD defect synthetically (a deposit on day 0 and day 3, records from day 0, first mark days later, live wallet smaller than the mark's), take `rows` + `key_inputs` from the derive and call `compose_curve(db, capture, venue="bybit")` then `assert_trustworthy(payload)` (`test_nav_marks_compose_roundtrip.py:580-583`, Bybit key-mode case `:596-621`). Without the freeze the day-0..3 chain is NaN, the first stored row moves past the first deposit and the payload degrades with `out_of_window_flow`. Also assert the first stored return day is within one day of the first deposit, and call `replay_key_equity(returns, flows, anchor)` directly (default `history_reaches_inception=False`) for the 254 exemption flag (`opening_deposit_exempted == 1`, the shape at `test_allocator_equity_inception.py:250-281`). **No PROD value in any fixture.**
3. **Flow on S and S+1** (arms `flow-on-S`, `flow-on-S+1-before-read`, `flow-on-S+1-after-read`): oracle is the two-case arithmetic at `test_nav_marks_derive_apply.py:561-586`; assert the frozen chain plus `apply_marks` reproduces the stored mark level (compose roll-back to every mark: `rolled_back_levels` / `assert_rolls_back_to_every_mark`, `test_nav_marks_derive_apply.py:456-478`). **Neuter:** drop the `placed_flow_instants` addition. **Expected RED:** `flow-on-S+1-before-read`.
4. **Other venues unchanged (spy)**, two spies, no new venue call:
   - OKX and Binance share the ccxt branch and the same `else:` apply arm: with stored marks seeded, run the SAME fixture for `venue in ("okx","binance")` and for Bybit-without-marks; assert the combine spy's `args`/`kwargs` (`account_balance`, `external_flows`, record lists, `balance_error`, `open_unrealized_usd`, `full_history`) equal the recorded no-freeze baseline, and `account_balance == the live equity` for OKX/Binance. The existing shape is `test_realized_series_is_unchanged_by_the_l4_read` (`test_nav_marks_l4_read.py:751-794`, `_args(m).kwargs["account_balance"] == 1000.0`). Make live wallet != mark wallet here or the arm is vacuous. **Neuter:** remove the `venue == "bybit"` gate. **Expected RED:** arm `okx`.
   - `apply_marks` call identity: `patch("services.job_worker.apply_marks", wraps=real_apply_marks)` (`analytics-service/tests/test_mt5_derive_branch.py:2685-2701`, asserted at `:2721-2729` via `spy.call_args` -> `args[1]` flows, `kwargs["flow_instants"]`). The apply for a Bybit key must receive the FULL flows and the FULL instants (never the cut ones), `roll_basis="returns"`, `writer_terminal=None`. No other existing spy on `apply_marks` targets a ccxt venue (found: `test_mt5_derive_branch.py:2699,3362`, `test_key_mode_linked_strategy_recompute.py:829`, `test_nav_marks_composite*.py` use it as assert-not-called), so this is the first Bybit use of that patch.
   - Deribit, sFOX, MT5: the combine is not called (`:11924`), so assert only `apply_marks` args/`call_count` unchanged. Their harness imports are in `test_nav_marks_l4_read.py:663-680` (`tests.test_mtm_single_key`, `tests.test_nav_marks_reads._derive_mt5`, `tests.test_sfox_reconstruct`); reuse `test_okx_deribit_mt5_sfox_make_no_added_call` (`:657-748`) as the shape rather than rebuilding them.
5. **Rule untouched:** `tests/test_allocator_equity_inception.py` runs before and after, unedited, GREEN (pins at `:196` `test_non_adjacent_pre_window_flow_keeps_out_of_window_flow`, `:250`, `:300`, `:560`).

**Existing pins the freeze must keep GREEN (read them before editing; they are the regression net for the shared block):**
- `tests/test_nav_marks_l4_read.py:751-794` `test_realized_series_is_unchanged_by_the_l4_read`: compares `combine` call args across a run that stored a mark, one that refused, and one that skipped; asserts `account_balance == 1000.0`. It stays equal only because the fixture's first-mark wallet (nav 1025 - open 25) equals the live 1000.0. A frozen call that passes different-but-equal-valued lists is fine; one that changes argument TYPES (tuple vs list) or adds kwargs breaks `==`.
- `tests/test_nav_marks_l4_read.py:797-808` (`spy.await_args.args[1] == "bybit"`, one await): the live anchor read still happens exactly once.
- `tests/test_nav_marks_derive_apply.py:526-541`, `:1240-1293`; `tests/test_nav_marks_compose_roundtrip.py:596-621`: Bybit with stored marks and a mocked combine; pass trivially but must still pass.
- `tests/test_nav_marks_bybit_uta.py`, `tests/test_nav_marks_refusal_record.py`, `tests/test_derive_broker_dailies_dualmode.py::TestBybitUnifiedTransfersAreFlows` `:3562-3724` (real combine, Bybit, no marks: the read of `read_key_marks` returns `[]` through the MagicMock chain, so the freeze must treat "no marks" as today's path exactly).

## Shared Patterns

### One DB read through `db_execute`, never a venue call
**Source:** `analytics-service/services/job_worker.py:11810-11813` (and `:12500-12502`)
**Apply to:** the Bybit marks pre-read in the freeze block.
```python
_clip_marks = await db_execute(
    lambda: read_key_marks(ctx.supabase, ctx.key_row["id"])
)
```
Tests patch `services.job_worker.db_execute` with `AsyncMock(side_effect=lambda fn: fn())` (`test_nav_marks_l4_read.py:264`). The extra read is Bybit-gated so OKX/Binance/Deribit/MT5/sFOX make the same number of `read_key_marks` calls as today (part of the argument-identity claim).

### Counts-and-ISO-day-only logging (T-73-02)
**Source:** `analytics-service/services/job_worker.py:6708-6711`, `:6752-6756`
**Apply to:** any log line the freeze adds. No amounts, ids or wallet figures; the closed set of reason tokens is untouched (this phase adds no degrade reason).

### Fail-loud, never substitute
**Source:** `analytics-service/services/nav_twr.py::chain_linked_twr` (guard NaN days; "NEVER substitute") and `nav_marks_apply.py` rule 4. **Apply to:** a non-positive first-mark wallet falls back to today's arguments; never clamp or fabricate a base.

### PROOF-01 record
**Source:** CONTEXT "Evidence"; docstring tables in `tests/test_okx_sparse_first_mark.py:46-67` and `tests/test_allocator_equity_inception.py:28-38` (neuter id, edit, arms that go RED).
**Apply to:** the new test module docstring: one row per gate with the neuter edit and the arm that goes RED FIRST; the SUMMARY records command, verbatim RED and GREEN lines, `cp` back from a byte backup and `cmp` silent. Never `git checkout/restore/stash`.

## No Analog Found

| File / need | Role | Reason |
|-------------|------|--------|
| A single harness with real combine + Bybit + stored marks + both modes | test harness | Closest are `_derive_with_real_combine` (strategy mode, real combine, marks) and `derive_key_ccxt` (key mode, mocked combine, marks). The new file composes them; `_derive_with_real_combine` has `real_flow_rows` for the converter but no `unified=` for Bybit flows, so patch `fetch_bybit_unified_flows` as `_ccxt_key_derive_with_real_combine` does |
| Rule-10 flow placement on a Bybit key with real instants through the real converter | test | PROD data has no flow within 6 weeks of S (RESEARCH Pattern 2 guard 2); synthetic arms only (copy `test_nav_marks_derive_apply.py:561-586`) |

## Metadata

**Analog search scope:** `analytics-service/services/{job_worker,unit_switch_series,nav_marks_apply,nav_marks,nav_twr,broker_dailies,allocator_equity_derive}.py`; `analytics-service/tests/{test_nav_marks_*,test_okx_reach_guard,test_okx_sparse_first_mark,test_derive_broker_dailies_dualmode,test_allocator_equity_inception,test_mt5_derive_branch}.py`.
**Combine call sites in `services/` (grep):** `job_worker.py:12285` (derive, both modes, IN scope), `job_worker.py:16651` (`_reconstruct_ccxt_member`, composite, NOT in scope), `unit_switch_series.py:336/380/419/481/490` (OKX switched builder; the `:419` early run is the analog, not a target).
**Pattern extraction date:** 2026-12-20
