"""Phase 291 plan 01 (FX-02): the price-read census.

WHY this test exists: a EUR row in ``account_unit._NATIVE_FLOORS`` (plan 291-12)
would price EUR at the BTC close at every site that tests ``unit.native`` with no
code check, which inflates a balance about 60,000x and says nothing. This test
makes every site that reads a native price, or classifies a unit, a REVIEWED one:

* an AST scan of ``services/``, ``routers/``, ``scripts/`` and the top-level
  entry modules finds every reference to the seven price-read names below, keyed
  by (file, enclosing function qualname, name). The key survives line drift.
* the scan must equal the checked-in :data:`CENSUS` exactly: a new site, a vanished
  site and a changed count each fail, with the offending key named.
* each site carries ONE reason class. ``pending-pr-b`` marks a key-mode or poll
  site that still prices any native unit at BTC closes or gates on the BTC code;
  plans 291-07 to 291-12 route them, and :data:`PENDING_PR_B` only shrinks.
* every native unit with floors in ``account_unit._NATIVE_FLOORS`` must have a
  price source in ``native_price_sources`` (the assumption-delta invariant: a
  future native unit cannot be admitted without one).

References are counted whether they are calls or bare names (a callback passed
on is a read site too). Docstrings and comments are not code and never count.
"""

from __future__ import annotations

import ast
from pathlib import Path

from services import account_unit
from services.native_price_sources import PRICED_NATIVE_UNITS

_ROOT = Path(__file__).resolve().parent.parent
_SCAN_DIRS = ("services", "routers", "scripts")

# The seven names whose appearance means "a price is read, or a unit is classified".
WATCHED_NAMES = frozenset(
    {
        "read_btc_closes",
        "UsdSeriesConverter",
        "price_live_balance",
        "price_live_balance_stamped",
        "_usable_closes",
        "classify_account_currency",
        "load_unit_prices",
    }
)

# Reason classes: converter | registry | btc-only A-2 | btc-switch-coin |
# bybit-btc-leg | classification | pending-pr-b.
CENSUS: dict[tuple[str, str, str], tuple[int, str]] = {
    ("routers/match.py", "_score_one_allocator", "UsdSeriesConverter"): (1, "btc-only A-2"),
    ("routers/portfolio.py", "_compute_portfolio_analytics", "UsdSeriesConverter"): (1, "btc-only A-2"),
    ("routers/portfolio.py", "portfolio_bridge", "UsdSeriesConverter"): (1, "btc-only A-2"),
    ("routers/portfolio.py", "portfolio_optimizer", "UsdSeriesConverter"): (1, "btc-only A-2"),
    ("routers/portfolio.py", "verify_strategy", "UsdSeriesConverter"): (1, "btc-only A-2"),
    ("routers/simulator.py", "portfolio_simulator", "UsdSeriesConverter"): (1, "btc-only A-2"),
    ("scripts/flowtiming_dry_run.py", "mt5_after", "classify_account_currency"): (1, "classification"),
    ("scripts/mt5_soak.py", "reconcile_parity", "classify_account_currency"): (1, "classification"),
    ("scripts/mt5offset_dry_run.py", "key_shift", "classify_account_currency"): (1, "classification"),
    ("services/allocator_positions.py", "_fetch_mt5_account_rows", "classify_account_currency"): (1, "classification"),
    ("services/allocator_positions.py", "_fetch_mt5_account_rows", "price_live_balance"): (1, "pending-pr-b"),
    ("services/allocator_positions.py", "_fetch_mt5_account_rows", "read_btc_closes"): (1, "pending-pr-b"),
    ("services/benchmark.py", "get_btc_closes", "read_btc_closes"): (1, "btc-only A-2"),
    ("services/job_worker.py", "_BybitBtcCloseSource.get", "price_live_balance"): (2, "bybit-btc-leg"),
    ("services/job_worker.py", "_BybitBtcCloseSource.get", "read_btc_closes"): (2, "bybit-btc-leg"),
    ("services/job_worker.py", "_convert_native_key_to_usd", "_usable_closes"): (1, "pending-pr-b"),
    ("services/job_worker.py", "_fetch_mt5_account_balance", "classify_account_currency"): (1, "classification"),
    ("services/job_worker.py", "_switched_key_usd", "_usable_closes"): (1, "btc-switch-coin"),
    ("services/job_worker.py", "run_derive_broker_dailies_job", "_usable_closes"): (1, "pending-pr-b"),
    ("services/job_worker.py", "run_derive_broker_dailies_job", "classify_account_currency"): (1, "classification"),
    ("services/job_worker.py", "run_derive_broker_dailies_job", "read_btc_closes"): (1, "pending-pr-b"),
    ("services/job_worker.py", "run_derive_broker_dailies_job._book_switched_series", "_usable_closes"): (2, "btc-switch-coin"),
    ("services/job_worker.py", "run_derive_broker_dailies_job._book_switched_series", "read_btc_closes"): (2, "btc-switch-coin"),
    ("services/job_worker.py", "run_derive_broker_dailies_job._persist_account_unit", "price_live_balance"): (1, "pending-pr-b"),
    ("services/job_worker.py", "run_derive_broker_dailies_job._run_key_mode_compose_epilogue", "price_live_balance"): (1, "pending-pr-b"),
    ("services/mt5_read.py", "_settle_deal_history", "classify_account_currency"): (1, "classification"),
    ("services/native_price_sources.py", "load_unit_prices", "_usable_closes"): (1, "registry"),
    ("services/native_price_sources.py", "load_unit_prices", "read_btc_closes"): (1, "registry"),
    ("services/native_to_usd.py", "convert_native_levels_to_usd", "_usable_closes"): (1, "converter"),
    ("services/native_to_usd.py", "convert_native_returns_to_usd", "_usable_closes"): (1, "converter"),
    ("services/native_to_usd.py", "price_live_balance", "_usable_closes"): (1, "converter"),
    ("services/native_to_usd.py", "price_live_balance_stamped", "_usable_closes"): (1, "converter"),
    ("services/nav_marks.py", "build_mark_read", "price_live_balance"): (2, "pending-pr-b"),
    ("services/strategy_matching.py", "_best_effort_btc_closes", "read_btc_closes"): (1, "btc-only A-2"),
    ("services/strategy_matching.py", "find_matched_strategy", "UsdSeriesConverter"): (1, "btc-only A-2"),
    ("services/unit_switch_series.py", "build_switched_series", "_usable_closes"): (1, "btc-switch-coin"),
    ("services/unit_switch_series.py", "build_switched_series", "classify_account_currency"): (1, "btc-switch-coin"),
}

# The frozen set of `pending-pr-b` sites. It only shrinks: plans 291-07 to 291-12
# route each one through the registry and delete it here AND from CENSUS.
PENDING_PR_B: frozenset[tuple[str, str, str]] = frozenset(
    {
        ("services/allocator_positions.py", "_fetch_mt5_account_rows", "price_live_balance"),
        ("services/allocator_positions.py", "_fetch_mt5_account_rows", "read_btc_closes"),
        ("services/job_worker.py", "_convert_native_key_to_usd", "_usable_closes"),
        ("services/job_worker.py", "run_derive_broker_dailies_job", "_usable_closes"),
        ("services/job_worker.py", "run_derive_broker_dailies_job", "read_btc_closes"),
        ("services/job_worker.py", "run_derive_broker_dailies_job._persist_account_unit", "price_live_balance"),
        ("services/job_worker.py", "run_derive_broker_dailies_job._run_key_mode_compose_epilogue", "price_live_balance"),
        ("services/nav_marks.py", "build_mark_read", "price_live_balance"),
    }
)
PENDING_PR_B_CEILING = 8


def _py_files() -> list[Path]:
    files = [p for d in _SCAN_DIRS for p in (_ROOT / d).rglob("*.py")]
    files += list(_ROOT.glob("*.py"))
    return sorted(p for p in files if "__pycache__" not in p.parts)


class _Visitor(ast.NodeVisitor):
    def __init__(self, rel: str, found: dict[tuple[str, str, str], int]) -> None:
        self._rel = rel
        self._found = found
        self._stack: list[str] = []

    def _scope(self, node: ast.FunctionDef | ast.AsyncFunctionDef | ast.ClassDef) -> None:
        self._stack.append(node.name)
        self.generic_visit(node)
        self._stack.pop()

    def visit_FunctionDef(self, node: ast.FunctionDef) -> None:
        self._scope(node)

    def visit_AsyncFunctionDef(self, node: ast.AsyncFunctionDef) -> None:
        self._scope(node)

    def visit_ClassDef(self, node: ast.ClassDef) -> None:
        self._scope(node)

    def _hit(self, name: str) -> None:
        key = (self._rel, ".".join(self._stack) or "<module>", name)
        self._found[key] = self._found.get(key, 0) + 1

    def visit_Name(self, node: ast.Name) -> None:
        if node.id in WATCHED_NAMES and isinstance(node.ctx, ast.Load):
            self._hit(node.id)

    def visit_Attribute(self, node: ast.Attribute) -> None:
        if node.attr in WATCHED_NAMES and isinstance(node.ctx, ast.Load):
            self._hit(node.attr)
        self.generic_visit(node)


def scan_sites() -> dict[tuple[str, str, str], int]:
    found: dict[tuple[str, str, str], int] = {}
    for path in _py_files():
        rel = path.relative_to(_ROOT).as_posix()
        _Visitor(rel, found).visit(ast.parse(path.read_text(encoding="utf-8"), filename=rel))
    return found


def test_census_every_site_is_listed() -> None:
    """A new price-read site must be reviewed and added to CENSUS with a reason."""
    found = scan_sites()
    unlisted = {k: n for k, n in found.items() if k not in CENSUS}
    assert not unlisted, (
        "unreviewed price-read site(s): list each in CENSUS with a reason class, and if it "
        f"prices a native unit with BTC closes route it through the registry instead: {unlisted}"
    )
    wrong_count = {k: (found[k], CENSUS[k][0]) for k in found if k in CENSUS and found[k] != CENSUS[k][0]}
    assert not wrong_count, f"site count changed (found, listed): {wrong_count}"


def test_census_no_listed_site_vanished() -> None:
    """A listed site that is gone must be removed from CENSUS (a stale entry would
    excuse a future site at the same key)."""
    found = scan_sites()
    vanished = sorted(k for k in CENSUS if k not in found)
    assert not vanished, f"CENSUS lists site(s) the code no longer has: {vanished}"


def test_census_pending_pr_b_only_shrinks() -> None:
    pending_in_census = {k for k, (_n, reason) in CENSUS.items() if reason == "pending-pr-b"}
    assert pending_in_census == set(PENDING_PR_B), (
        "PENDING_PR_B and the pending-pr-b rows of CENSUS must be the same set; a new "
        f"pending site is not allowed (route it through the registry): "
        f"{sorted(pending_in_census ^ set(PENDING_PR_B))}"
    )
    assert len(PENDING_PR_B) <= PENDING_PR_B_CEILING


def test_census_reasons_are_from_the_closed_vocabulary() -> None:
    allowed = {
        "converter",
        "registry",
        "btc-only A-2",
        "btc-switch-coin",
        "bybit-btc-leg",
        "classification",
        "pending-pr-b",
    }
    bad = {k: r for k, (_n, r) in CENSUS.items() if r not in allowed}
    assert not bad, bad


def test_every_native_unit_with_floors_has_a_price_source() -> None:
    """Admitting a native unit to the floors table without a price source would
    price it at the BTC close at every `unit.native` site."""
    missing = set(account_unit._NATIVE_FLOORS) - set(PRICED_NATIVE_UNITS)
    assert not missing, f"native unit(s) with floors but no registered price source: {sorted(missing)}"
