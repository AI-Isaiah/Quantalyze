# Phase 275: OPTIONREPLAY — Context

**Gathered:** 2026-12-14
**Status:** Closed as met by Phase 252 plan 08 (founder ruling 2026-12-14)
**Requirement:** VDATA-02 (covers `[189-OPTIONREPLAY-NEXT-MILESTONE]`)

## Phase Boundary

The ROADMAP goal: a Deribit key whose option-book replay raises `LedgerValuationError` (key C) gets replayed option values, or refuses by name, instead of the smoothed values and cash-basis days above +50% on the book's curve. The spec is the Phase 189 section in `milestones/v1.20-ROADMAP.md`, with its three row shapes and a read-only worker count first.

Before discuss, the premise was re-measured at HEAD (`82a553459`) against PROD. It no longer holds: key C's replay does not refuse any more. The phase closes on that reading, by the founder rulings below, with no code change.

## PROD readings, 2026-12-14 (read-only, Supabase MCP, marker query first)

Marker: `⛔ PRODUCTION — real customer data. …`. Keys are letters, as in Phase 185. Key A and key C are the two Deribit keys in the founder's book. Key C was identified as the key carrying 185's named 2026-02-28 day, beside key A's exact D-14 rows 0.6234 and 0.6475.

- **R-1, key basis.** All 8 Deribit `key_inputs` rows in `allocator_equity_derived` (computed 2026-12-14 between about 00:43Z and 01:46Z) read `options_basis=smoothed_mtm` and `options_activity=true`. None carries `options_cash_basis`. Key C's row is among them, so its derive builds the smoothed options basis and the amber caveat is cleared.
- **R-2, key C's derives.** Every `derive_broker_dailies` job for key C from 2026-11-20 to 2026-12-14 ended `done`, one a day.
- **R-3, the book curve.** The founder's book `equity_curve` (version 2) has exactly two days above +50%: 2025-07-13 (0.6234) and 2025-08-05 (0.6475). Both are key A's, already accepted by 185 D-14. No key C day is above +50% on the book curve.
- **R-4, key C's own rows.** Key C's `csv_daily_returns` have three days above +50%, now on the smoothed basis: 2026-02-28 +1.8113, 2026-03-02 +0.5514 and 2026-03-03 +0.5121. 2026-09-06, one of 185's three named cash days, now reads +0.0228. All three sit inside a run of large withdrawals from 2026-02-23 to 2026-03-06 (key C's `flows`). Note: `csv_daily_returns.updated_at` is set only on insert, so it says nothing about when a value last changed.
- **R-5, why the refusal is gone (most likely cause, not proven per key).** Key C is a member of a three-member composite that also holds key A. Phase 252's PROD probe of 2026-11-27 12:43Z refused member m3 with `OptionExerciseRowError`, shape exercise / change zero / position zero. That is the 189 spec's shape (1). Founder decision 2026-11-27 ("Accept measured shape only (Recommended)") admitted exactly that shape in v0.133.107.0 (#1400, `5413ce580`). The 18:36Z re-run read pass for 3 of 3 members. The probe names only the first refusal per member, so the pass also shows no other refusal remains. That m3 is key C is inferred from the membership and R-1, not read from the probe.

## The three row shapes at HEAD

| Shape (189 spec) | Code at HEAD (`services/deribit_txn.py`) | Gate (`tests/test_deribit_assignment.py`) |
|---|---|---|
| 1. option `exercise` row | the measured shape (change zero, position present and zero) closes the position to 0 on its UTC day; every other shape raises `OptionExerciseRowError` by name | `test_d09_measured_shape_exercise_closes_in_the_replay`, `test_d09_smoothed_e2e_measured_shape_exercise_then_later_activity_ingests`, `test_d09_every_exercise_shape_but_the_measured_one_still_refuses_byte_identically` (9 shapes), `test_d09_an_exercise_row_refuses_in_the_replay`, `test_d09_exercise_refusal_is_its_own_class_with_the_same_instrument_census` |
| 2. `expiry` with a present, non-zero `position` | `_expiry_close` raises `OptionExpiryRowError` ("expiry row carries a nonzero position") | `test_d09_an_unobserved_expiry_shape_refuses_in_the_replay[nonzero_position]`, `test_d09_expiry_refusals_are_their_own_class_with_the_row_shape[nonzero_position]` |
| 3. `expiry` with a non-numeric `change` or `position` | `_expiry_close` re-raises `_coerce_float`'s text as `OptionExpiryRowError` | `test_d09_non_numeric_expiry_position_keeps_the_coerce_float_text_and_the_subclass`, `test_d09_non_numeric_expiry_change_keeps_the_coerce_float_text_and_the_subclass` |

Each shape is valued by its measured meaning or refused by a named reason, and no shape invents data.

## Decisions

- **D-01 — Close 275 as met by Phase 252 plan 08.** Founder 2026-12-14, AskUserQuestion via the coordinator, verbatim ruling as relayed: "close 275 as met by Phase 252 plan 08, exactly as you recommended (PROD readings in CONTEXT/VERIFICATION with key letters only, PROOF-01 on the existing three shape gates, dated corrections to SC-1/SC-3/VDATA-02 recording the dropped worker count, delete TODOS [189-OPTIONREPLAY-NEXT-MILESTONE], CHANGELOG + version bump). No worker run."
  - SC-1's read-only worker count is dropped: nothing refuses any more, so a count would only record history. No worker run was taken, so SC-3's "every worker run carries the founder's recorded approval" holds with no run.
  - No analytics code changes in this phase.
- **D-02 — Accept key C's three per-key days above +50% as named.** Founder 2026-12-14, AskUserQuestion via the coordinator, verbatim ruling as relayed: "accept key C's three per-key days above +50% (2026-02-28 +181%, 03-02 +55%, 03-03 +51%) as named, recorded the way D-14 recorded key A's."
  - They are smoothed values from a replay that now builds, not cash days from a failed replay. They do not reach the book curve above +50% (R-3). This is the same kind of acceptance as 185 D-14 for key A's 2025-07-13 and 2025-08-05.

## Canonical refs

- `.planning/milestones/v1.20-ROADMAP.md` `### Phase 189` (the spec)
- `.planning/milestones/v1.20-phases/185-deribitflowtime-*/185-CONTEXT.md` (D-10, D-14) and `185-02-SUMMARY.md`, `185-03-SUMMARY.md`, `185-10-SUMMARY.md`
- `CHANGELOG.md` `[0.133.107.0]` and `[0.133.103.2]` (Phase 252 plan 08 and the probe reading)
- `analytics-service/services/deribit_txn.py` `replay_option_positions`, `_expiry_close`
- `analytics-service/tests/test_deribit_assignment.py`
