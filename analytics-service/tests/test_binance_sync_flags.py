"""Phase 253 BINANCECURSOR plan 04 (SC-3, D-08, D-09): the sync-time `binance_*` flag allowlist,
its shape validators, the carry, the clear and the guarded prior-flags read.

WHY THIS MATTERS. The Binance sync writes `binance_stop_below_cursor` and eight sibling keys onto
`strategy_analytics.data_quality_flags`; the chained derive prestamp and the CSV rebuild replace
that column wholesale, so each key is carried by an EXPLICIT allowlist (never a prefix match: a
later `binance_*` key written for another purpose must not be republished by accident) and a
malformed value is dropped rather than republished. The parity scan ties the allowlist to the
producers in `services/exchange.py` and `services/job_worker.py`, so adding a producer without
adding it here fails this file instead of silently dropping the key at the first derive.

NEUTER (PROOF-01; recorded verbatim in the 253-04 SUMMARY):
  F5 remove `binance_deadline_symbol_count` from BINANCE_SYNC_FLAG_KEYS:
     test_the_allowlist_equals_the_set_of_binance_keys_the_producers_write goes RED.

Phase 272 plan 03 (TODO-03) adds the OKX twin `okx_fills_reach_clamped` (OKX_SYNC_FLAG_KEYS, its
own tuple, so the nine-Binance-key pins below stay as they were). Neuters (272-03-SUMMARY):
  F-N1 make carry_binance_sync_flags iterate the Binance tuple only: test_okx_flag_is_carried_with_its_shape
       (and the derive and CSV carry arms) go RED.
  F-N2 make `_valid` accept any truthy OKX value: test_okx_flag_only_true_is_carried goes RED.
"""

from __future__ import annotations

import ast
import logging
from pathlib import Path
from typing import Any
from unittest.mock import MagicMock

import pytest

from services.binance_sync_flags import (
    BINANCE_SYNC_FLAG_KEYS,
    OKX_SYNC_FLAG_KEYS,
    SYMBOL_LIST_COUNT_KEYS,
    carry_binance_sync_flags,
    clear_absent_binance_sync_flags,
    read_binance_sync_flags,
    symbol_lists_to_counts,
)

_SERVICES = Path(__file__).resolve().parent.parent / "services"

_VALID: dict[str, Any] = {
    "binance_fills_reach_clamped": True,
    "binance_fill_cursor_advance_plus1": True,
    "binance_stop_below_cursor": True,
    "binance_partial_symbol_count": 2,
    "binance_unlisted_symbol_count": 1,
    "binance_page_cap_symbol_count": 1,
    "binance_untimed_page_symbol_count": 3,
    "binance_deadline_symbol_count": 1,
    "binance_read_through_ms": 1780304400000,
}


def test_the_fixture_names_exactly_the_nine_allowlisted_keys() -> None:
    assert set(_VALID) == set(BINANCE_SYNC_FLAG_KEYS)
    assert len(BINANCE_SYNC_FLAG_KEYS) == 9


@pytest.mark.parametrize("key", sorted(_VALID))
def test_every_allowlisted_key_is_carried_with_its_shape(key: str) -> None:
    carried = carry_binance_sync_flags({key: _VALID[key], "csv_source": True})
    assert carried == {key: _VALID[key]}


@pytest.mark.parametrize("legacy_key", sorted(SYMBOL_LIST_COUNT_KEYS))
def test_a_legacy_symbol_list_is_never_carried(legacy_key: str) -> None:
    """A row written before Phase 265 can hold the list itself. The allowlist names counts only,
    so the derive prestamp and the CSV rebuild drop the list instead of republishing symbol
    names on the anon-readable column."""
    assert carry_binance_sync_flags({legacy_key: ["ZQXOLD265USDT"], "csv_source": True}) == {}


_TRUE_KEYS = [
    "binance_fills_reach_clamped",
    "binance_fill_cursor_advance_plus1",
    "binance_stop_below_cursor",
]
_COUNT_KEYS = [
    "binance_partial_symbol_count",
    "binance_unlisted_symbol_count",
    "binance_page_cap_symbol_count",
    "binance_untimed_page_symbol_count",
    "binance_deadline_symbol_count",
]


@pytest.mark.parametrize("key", _TRUE_KEYS)
@pytest.mark.parametrize("bad", [False, 1, "x", None, ["x"], {}])
def test_a_true_only_key_rejects_anything_but_true(key: str, bad: object) -> None:
    assert carry_binance_sync_flags({key: bad}) == {}


@pytest.mark.parametrize("key", _COUNT_KEYS)
@pytest.mark.parametrize(
    "bad", [0, -1, True, False, 1.5, "2", None, ["BTCUSDT"], [], {"a": 1}]
)
def test_a_symbol_count_key_rejects_anything_but_a_positive_non_bool_int(
    key: str, bad: object
) -> None:
    assert carry_binance_sync_flags({key: bad}) == {}


@pytest.mark.parametrize("bad", [True, False, -1, 1.5, "1780304400000", None, [1]])
def test_the_read_through_key_rejects_anything_but_a_non_negative_non_bool_int(
    bad: object,
) -> None:
    assert carry_binance_sync_flags({"binance_read_through_ms": bad}) == {}


def test_zero_is_a_valid_read_through_instant() -> None:
    assert carry_binance_sync_flags({"binance_read_through_ms": 0}) == {"binance_read_through_ms": 0}


@pytest.mark.parametrize("flags", [None, [], "x", 3, MagicMock()])
def test_a_non_dict_input_carries_nothing_and_never_raises(flags: object) -> None:
    assert carry_binance_sync_flags(flags) == {}


def test_a_key_outside_the_allowlist_is_never_carried() -> None:
    carried = carry_binance_sync_flags(
        {
            "sync_truncated_okx": True,
            "daily_pnl_malformed_binance": True,
            "daily_pnl_binance_income_fallback": True,
            "binance_something_new": True,
            "binance_stop_below_cursor": True,
        }
    )
    assert carried == {"binance_stop_below_cursor": True}


def test_clear_pops_every_allowlisted_key_the_fresh_flags_lack() -> None:
    existing = {**_VALID, "csv_source": True, "sync_truncated_okx": True}
    assert clear_absent_binance_sync_flags(existing, {}) is True
    assert existing == {"csv_source": True, "sync_truncated_okx": True}


def test_clear_keeps_a_key_the_fresh_run_raised_and_reports_the_rest() -> None:
    existing = {**_VALID}
    fresh = {"binance_page_cap_symbol_count": 1}
    assert clear_absent_binance_sync_flags(existing, fresh) is True
    assert set(existing) == {"binance_page_cap_symbol_count"}


def test_clear_reports_false_when_nothing_was_popped() -> None:
    existing = {"csv_source": True, "binance_stop_below_cursor": True}
    assert clear_absent_binance_sync_flags(existing, {"binance_stop_below_cursor": True}) is False
    assert existing == {"csv_source": True, "binance_stop_below_cursor": True}


# --- Phase 272 plan 03 (TODO-03): the OKX key ---------------------------------------------------


def test_okx_flag_is_carried_with_its_shape() -> None:
    """The sync writes it, the derive prestamp and the CSV rebuild would erase it: only the carry
    keeps the clamp signal alive for the operator. Nothing else on the row rides along."""
    assert carry_binance_sync_flags(
        {"okx_fills_reach_clamped": True, "csv_source": True}
    ) == {"okx_fills_reach_clamped": True}


@pytest.mark.parametrize("bad", [False, 1, "x", None, ["x"], {}])
def test_okx_flag_only_true_is_carried(bad: object) -> None:
    """A tampered or malformed value on the anon-readable column is dropped, never republished."""
    assert carry_binance_sync_flags({"okx_fills_reach_clamped": bad}) == {}


def test_the_binance_allowlist_is_still_nine_binance_keys() -> None:
    """The OKX key lives in its own tuple: an OKX key inside the Binance one would be a misnomer
    and would break the nine-key pins above."""
    assert len(BINANCE_SYNC_FLAG_KEYS) == 9
    assert all(k.startswith("binance_") for k in BINANCE_SYNC_FLAG_KEYS)
    assert not set(BINANCE_SYNC_FLAG_KEYS) & set(OKX_SYNC_FLAG_KEYS)


def test_the_okx_allowlist_names_a_key_the_okx_reader_produces() -> None:
    """Tie the OKX allowlist to the producer in services/exchange.py, by exact name (never the
    `okx_` prefix): `sync_truncated_okx` and `sync_truncated_okx_pages` are OKX producers too, but
    they hold the cursor and must never be carried."""
    produced = _first_arg_constants(ast.parse((_SERVICES / "exchange.py").read_text()), "_record_dq_flag")
    assert produced, "the scan found no producer: it has gone blind"
    assert set(OKX_SYNC_FLAG_KEYS) <= produced
    for cursor_key in ("sync_truncated_okx", "sync_truncated_okx_pages"):
        assert cursor_key in produced
        assert cursor_key not in OKX_SYNC_FLAG_KEYS


def test_the_guarded_read_carries_the_okx_flag() -> None:
    """The failed stamps read the stored row through this guarded read, so it must carry the OKX
    key too, or a failed derive erases it."""
    client = _client({"data_quality_flags": {"csv_source": True, "okx_fills_reach_clamped": True}})
    assert read_binance_sync_flags(client, "strat-1") == {"okx_fills_reach_clamped": True}


def test_a_failure_stamp_keeps_the_mt5_weekend_marker_with_the_series_it_describes() -> None:
    """A failed derive replaces the flags but leaves the last series on the row, and portfolios
    and Scenario still blend it. Without its marker their volatility would silently change."""
    stored = {"csv_source": True, "weekend_market": "open"}
    assert read_binance_sync_flags(_client({"data_quality_flags": stored}), "s") == {"weekend_market": "open"}
    stored["weekend_market"] = "shut"
    assert read_binance_sync_flags(_client({"data_quality_flags": stored}), "s") == {}


def test_clear_with_okx_keys_pops_only_the_okx_key() -> None:
    """The clear is venue-scoped through `keys`: an OKX read must never pop a Binance key."""
    existing: dict[str, Any] = {**_VALID, "okx_fills_reach_clamped": True, "csv_source": True}
    assert clear_absent_binance_sync_flags(existing, {}, keys=OKX_SYNC_FLAG_KEYS) is True
    assert existing == {**_VALID, "csv_source": True}


def _client(answer: object) -> MagicMock:
    client = MagicMock()
    execute = client.table.return_value.select.return_value.eq.return_value.maybe_single.return_value.execute
    if isinstance(answer, Exception):
        execute.side_effect = answer
    else:
        execute.return_value = MagicMock(data=answer)
    return client


def test_the_guarded_read_returns_the_carried_keys_of_the_stored_row() -> None:
    client = _client(
        {"data_quality_flags": {"csv_source": True, "binance_stop_below_cursor": True, "x": 1}}
    )
    assert read_binance_sync_flags(client, "strat-1") == {"binance_stop_below_cursor": True}
    client.table.assert_called_once_with("strategy_analytics")


@pytest.mark.parametrize("answer", [None, {}, {"data_quality_flags": None}, MagicMock()])
def test_the_guarded_read_of_no_row_or_no_keys_is_empty(answer: object) -> None:
    assert read_binance_sync_flags(_client(answer), "strat-1") == {}


def test_the_guarded_read_never_raises_and_logs_one_warning_naming_the_strategy(
    caplog: pytest.LogCaptureFixture,
) -> None:
    with caplog.at_level(logging.WARNING):
        out = read_binance_sync_flags(_client(RuntimeError("refused")), "strat-boom")
    assert out == {}
    named = [r for r in caplog.records if r.levelno == logging.WARNING and "strat-boom" in r.getMessage()]
    assert len(named) == 1
    assert "RuntimeError" in named[0].getMessage()


def _first_arg_constants(tree: ast.AST, func_name: str) -> set[str]:
    out: set[str] = set()
    for node in ast.walk(tree):
        if (
            isinstance(node, ast.Call)
            and isinstance(node.func, ast.Name)
            and node.func.id == func_name
            and node.args
            and isinstance(node.args[0], ast.Constant)
            and isinstance(node.args[0].value, str)
        ):
            out.add(node.args[0].value)
    return out


def _subscript_assign_constants(tree: ast.AST, target_name: str) -> set[str]:
    out: set[str] = set()
    for node in ast.walk(tree):
        if not isinstance(node, ast.Assign):
            continue
        for target in node.targets:
            if (
                isinstance(target, ast.Subscript)
                and isinstance(target.value, ast.Name)
                and target.value.id == target_name
                and isinstance(target.slice, ast.Constant)
                and isinstance(target.slice.value, str)
            ):
                out.add(target.slice.value)
    return out


def test_the_allowlist_equals_the_set_of_binance_keys_the_producers_write() -> None:
    """The producers: every `_record_dq_flag("binance_...", ...)` in services/exchange.py (the
    fills read) plus every `exchange_dq_flags["binance_..."] = ...` in services/job_worker.py (the
    worker's own `binance_stop_below_cursor`). A key added to a producer and not to the allowlist
    would be dropped by the first derive; a key left in the allowlist after its producer is gone
    is dead weight that still gets republished."""
    exchange_tree = ast.parse((_SERVICES / "exchange.py").read_text())
    worker_tree = ast.parse((_SERVICES / "job_worker.py").read_text())
    produced = {
        k
        for k in _first_arg_constants(exchange_tree, "_record_dq_flag")
        if k.startswith("binance_")
    } | {
        k
        for k in _subscript_assign_constants(worker_tree, "exchange_dq_flags")
        if k.startswith("binance_")
    }
    assert produced, "the scan found no producer: it has gone blind"
    # The producers drain symbol LISTS; the stored shape is a count (Phase 265), so each drained
    # list name is mapped through SYMBOL_LIST_COUNT_KEYS before it is compared with the allowlist.
    # A new producer, or a stale allowlist entry, still reddens this in both directions.
    stored = {SYMBOL_LIST_COUNT_KEYS.get(k, k) for k in produced}
    assert stored == set(BINANCE_SYNC_FLAG_KEYS)


def test_every_symbol_count_key_is_the_count_of_a_produced_symbol_list() -> None:
    """The map must not name a list no producer writes: a renamed producer would leave its
    count key permanently absent while the allowlist still carried it."""
    exchange_tree = ast.parse((_SERVICES / "exchange.py").read_text())
    produced = _first_arg_constants(exchange_tree, "_record_dq_flag")
    assert set(SYMBOL_LIST_COUNT_KEYS) <= produced


_PLANTED = {
    "binance_partial_symbols": ["ZQXA265USDT", "ZQXB265USDT"],
    "binance_unlisted_symbols": ["ZQXC265USDT"],
    "binance_page_cap_symbols": ["ZQXD265USDT"],
    "binance_untimed_page_symbols": ["ZQXE265USDT"],
    "binance_deadline_symbols": ["ZQXF265USDT", "ZQXG265USDT", "ZQXH265USDT"],
    "fee_currency_mismatch_samples": ["ZQXI265USDT:ZQXFEE265"],
    "unknown_trade_side_samples": ["ZQXJ265USDT:zqxside265"],
}


def test_symbol_lists_to_counts_maps_each_of_the_seven_lists_to_its_count() -> None:
    public, names = symbol_lists_to_counts({**_PLANTED, "binance_stop_below_cursor": True})
    assert public == {
        "binance_stop_below_cursor": True,
        "binance_partial_symbol_count": 2,
        "binance_unlisted_symbol_count": 1,
        "binance_page_cap_symbol_count": 1,
        "binance_untimed_page_symbol_count": 1,
        "binance_deadline_symbol_count": 3,
        "fee_currency_mismatch_sample_count": 1,
        "unknown_trade_side_sample_count": 1,
    }
    assert names == _PLANTED
    assert len(SYMBOL_LIST_COUNT_KEYS) == 7


def test_symbol_lists_to_counts_never_mutates_its_input() -> None:
    """The cursor gate reads the drained lists by truthiness in the same function, so the mapping
    must build a new dict. Mutating the drain would silently disable the quiet-prefix hold."""
    src = {k: list(v) for k, v in _PLANTED.items()}
    before = {k: list(v) for k, v in src.items()}
    _public, names = symbol_lists_to_counts(src)
    assert src == before
    names["binance_partial_symbols"].append("MUTATED")
    assert src == before


@pytest.mark.parametrize("bad", [[], [1], ["ok", 2], "ZQXA265USDT", None, True, {"a": 1}])
def test_symbol_lists_to_counts_drops_a_malformed_list_with_neither_count_nor_names(
    bad: object,
) -> None:
    public, names = symbol_lists_to_counts({"binance_partial_symbols": bad, "other": 1})
    assert public == {"other": 1}
    assert names == {}
