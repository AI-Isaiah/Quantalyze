"""Phase 269 / DEBT-10 plan 06 - the SQL-to-worker contract of the refresh snapshot, pinned statically.

Two independently edited sides share one contract: the migration that defines
``public.capture_refresh_snapshot`` and ``public.restore_refresh_snapshot``, and the worker
(``services/job_worker.py``) that calls them over PostgREST and decides what to do with the
answer. Nothing but a protected refresh in PROD exercises the pair together, and a mismatch there
is silent in the wrong direction:

* a renamed parameter fails PostgREST with PGRST202 at the FIRST protected refresh, which makes
  hop 1 fail TRANSIENT on every retry;
* a renamed or reworded answer makes the worker treat a good capture as unconfirmed, or a good
  restore as "did not restore", and the log says the opposite of what happened;
* a fourth basis kind added to ``services/basis_series._KIND_BY_BASIS`` without the snapshot
  covering it would be LEFT UNRESTORED by a hop-2 failure, while every other kind came back, which
  is exactly the mixed generation this phase exists to remove. No other test would notice.

Every expected string below is built from an imported constant, the worker's own AST, or
``_KIND_BY_BASIS``; none is retyped from the migration. The migration is read with its ``--`` line
comments and ``/* */`` blocks stripped (string literals are respected), so a name that appears only
in a comment, or only in a ``COMMENT ON`` string, never satisfies a pin.

This module never skips and needs no database: a missing migration is a FAILURE naming the path.
The live end-to-end behaviour is ``tests/test_refresh_snapshot_restore_live.py``.

Neuters that redden it (recorded in the plan 06 SUMMARY): add a fourth entry to
``_KIND_BY_BASIS``; rename ``p_chain_job_id`` in the restore function's signature.
"""
from __future__ import annotations

import ast
import re
from pathlib import Path

import pytest

from services import job_worker
from services.basis_series import _KIND_BY_BASIS
from services.job_worker import (
    CAPTURE_REFRESH_SNAPSHOT_RPC,
    RESTORE_REFRESH_SNAPSHOT_RPC,
)

_REPO_ROOT = Path(__file__).resolve().parents[2]
_MIGRATION = _REPO_ROOT / "supabase" / "migrations" / "20261209150000_refresh_snapshot.sql"
_JOB_WORKER = _REPO_ROOT / "analytics-service" / "services" / "job_worker.py"

# The four strategy_analytics columns the founder ruling (2026-12-09, "Side table") names.
_SNAPSHOT_COLUMNS = (
    "data_quality_flags",
    "metrics_json_by_basis",
    "series_completeness",
    "unit_segments",
)

# What each function may answer, as the worker reads it. 'captured' and 'kept' are accepted by hop
# 1; 'restored' and 'superseded' by the restore hook ('superseded' is the correct no-write answer
# when a newer success landed, logged as a non-restore at WARNING); 'no_snapshot' is the answer the
# worker deliberately does NOT accept (it logs "not 'restored'" and keeps the protected stamp).
_CAPTURE_ANSWERS = frozenset({"captured", "kept"})
_RESTORE_ANSWERS = frozenset({"restored", "superseded", "no_snapshot"})


# ---------------------------------------------------------------------------
# Reading the migration
# ---------------------------------------------------------------------------
def strip_sql_comments(sql: str) -> str:
    """Remove ``--`` line comments and ``/* ... */`` block comments, keeping string literals.

    Walks the text once. Inside a single-quoted literal (``''`` is an escaped quote) nothing is a
    comment. Dollar-quote delimiters are not treated as strings: the function bodies are code and
    their comments must be stripped too.
    """
    out: list[str] = []
    i, n = 0, len(sql)
    while i < n:
        ch = sql[i]
        if ch == "'":
            j = i + 1
            while j < n:
                if sql[j] == "'":
                    if j + 1 < n and sql[j + 1] == "'":
                        j += 2
                        continue
                    break
                j += 1
            out.append(sql[i : j + 1])
            i = j + 1
        elif sql.startswith("--", i):
            j = sql.find("\n", i)
            i = n if j == -1 else j  # keep the newline
        elif sql.startswith("/*", i):
            j = sql.find("*/", i + 2)
            i = n if j == -1 else j + 2
        else:
            out.append(ch)
            i += 1
    return "".join(out)


def _migration_sql() -> str:
    assert _MIGRATION.is_file(), (
        f"the refresh-snapshot migration is missing at {_MIGRATION}: the contract pin has nothing "
        "to read, and a pin that cannot read its subject must fail, never skip"
    )
    return strip_sql_comments(_MIGRATION.read_text(encoding="utf-8"))


def _function(sql: str, name: str) -> tuple[list[str], str]:
    """The (parameter list, body) of ``CREATE FUNCTION public.<name>(...)`` in comment-stripped SQL.

    Matches only a real definition, so a ``COMMENT ON FUNCTION`` string or a GRANT never counts.
    Parameters come back whitespace-normalised, e.g. ``'p_strategy_id uuid'``.
    """
    match = re.search(
        r"CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+public\." + re.escape(name) + r"\s*\((?P<params>[^)]*)\)"
        r"(?P<head>.*?)\bAS\s+\$\$(?P<body>.*?)\$\$\s*;",
        sql,
        flags=re.DOTALL | re.IGNORECASE,
    )
    assert match is not None, (
        f"{_MIGRATION.name} defines no `CREATE FUNCTION public.{name}(...)` with a $$ body (comments "
        "stripped); the worker calls this name over PostgREST"
    )
    params = [" ".join(p.split()) for p in match.group("params").split(",") if p.strip()]
    return params, match.group("body")


# ---------------------------------------------------------------------------
# Reading the worker
# ---------------------------------------------------------------------------
def _worker_tree() -> ast.Module:
    return ast.parse(_JOB_WORKER.read_text(encoding="utf-8"), filename=str(_JOB_WORKER))


def _docstring_nodes(tree: ast.Module) -> set[int]:
    """ids of the docstring ``Constant`` nodes, so prose never counts as a code literal."""
    docs: set[int] = set()
    for node in ast.walk(tree):
        if isinstance(node, (ast.Module, ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
            body = node.body
            if (
                body
                and isinstance(body[0], ast.Expr)
                and isinstance(body[0].value, ast.Constant)
                and isinstance(body[0].value.value, str)
            ):
                docs.add(id(body[0].value))
    return docs


def _worker_code_string_literals() -> set[str]:
    """Every string constant in ``job_worker.py`` that is code (not a docstring, not a comment)."""
    tree = _worker_tree()
    docs = _docstring_nodes(tree)
    return {
        node.value
        for node in ast.walk(tree)
        if isinstance(node, ast.Constant) and isinstance(node.value, str) and id(node) not in docs
    }


def _worker_rpc_param_names(rpc_constant_name: str) -> list[frozenset[str]]:
    """The parameter-name sets the worker sends in every ``.rpc(<CONSTANT>, {...})`` call."""
    sent: list[frozenset[str]] = []
    for node in ast.walk(_worker_tree()):
        if (
            isinstance(node, ast.Call)
            and isinstance(node.func, ast.Attribute)
            and node.func.attr == "rpc"
            and len(node.args) >= 2
            and isinstance(node.args[0], ast.Name)
            and node.args[0].id == rpc_constant_name
            and isinstance(node.args[1], ast.Dict)
        ):
            keys = [k.value for k in node.args[1].keys if isinstance(k, ast.Constant)]
            sent.append(frozenset(str(k) for k in keys))
    return sent



# ---------------------------------------------------------------------------
# The pins
# ---------------------------------------------------------------------------
def test_the_comment_stripper_ignores_comments_and_keeps_literals() -> None:
    """The stripper the pins rely on can fail: a name only in a comment vanishes, a `--` inside a
    string literal survives. Without this, every pin below could pass on a comment."""
    sql = (
        "-- only_in_a_line_comment\n"
        "/* only_in_a_block\n comment */\n"
        "SELECT 'keeps -- this and it''s fine', real_name; -- trailing_comment\n"
    )
    stripped = strip_sql_comments(sql)
    assert "only_in_a_line_comment" not in stripped
    assert "only_in_a_block" not in stripped
    assert "trailing_comment" not in stripped
    assert "keeps -- this and it''s fine" in stripped
    assert "real_name" in stripped


@pytest.mark.parametrize(
    ("rpc_name", "label"),
    [
        (CAPTURE_REFRESH_SNAPSHOT_RPC, "capture"),
        (RESTORE_REFRESH_SNAPSHOT_RPC, "restore"),
    ],
)
def test_the_migration_defines_each_function_with_the_parameters_the_worker_sends(
    rpc_name: str, label: str
) -> None:
    """Both functions exist under the worker's constants, take exactly ``p_strategy_id uuid`` and
    ``p_chain_job_id uuid``, and the worker sends exactly those two parameter names."""
    params, _body = _function(_migration_sql(), rpc_name)
    assert params == ["p_strategy_id uuid", "p_chain_job_id uuid"], (
        f"{label}: the migration's parameters are {params}; the worker sends p_strategy_id and "
        "p_chain_job_id by name over PostgREST, so a rename fails at the first protected refresh"
    )
    constant_name = (
        "CAPTURE_REFRESH_SNAPSHOT_RPC" if label == "capture" else "RESTORE_REFRESH_SNAPSHOT_RPC"
    )
    sent = _worker_rpc_param_names(constant_name)
    assert sent, f"{label}: the worker has no `.rpc({constant_name}, {{...}})` call to pin"
    declared = frozenset(p.split()[0] for p in params)
    for keys in sent:
        assert keys == declared, (
            f"{label}: the worker sends parameters {sorted(keys)} but the migration declares "
            f"{sorted(declared)}"
        )


def test_the_worker_names_the_two_functions_it_calls() -> None:
    """The constants are the names the migration defines. They are also pinned by the previous test
    against the migration; this one fails first, and plainly, if a constant is edited."""
    assert CAPTURE_REFRESH_SNAPSHOT_RPC == "capture_refresh_snapshot"
    assert RESTORE_REFRESH_SNAPSHOT_RPC == "restore_refresh_snapshot"
    assert job_worker.REFRESH_SNAPSHOT_JOB_ID_KEY == "refresh_snapshot_job_id"


def test_the_answers_the_worker_accepts_are_the_answers_the_functions_return() -> None:
    """Each function returns exactly the answer set the worker's reading of it assumes, and the
    worker's accepted answers are real code literals there (a docstring mention does not count)."""
    sql = _migration_sql()
    for rpc_name, expected in (
        (CAPTURE_REFRESH_SNAPSHOT_RPC, _CAPTURE_ANSWERS),
        (RESTORE_REFRESH_SNAPSHOT_RPC, _RESTORE_ANSWERS),
    ):
        _params, body = _function(sql, rpc_name)
        returned = set(re.findall(r"RETURN\s+'([^']*)'", body))
        assert returned == expected, (
            f"{rpc_name} returns {sorted(returned)} but the worker is written against "
            f"{sorted(expected)}: an answer the worker does not know reads as 'unconfirmed'"
        )

    code_literals = _worker_code_string_literals()
    # The answers the worker CHECKS FOR. 'no_snapshot' is deliberately never matched: the restore
    # hook treats every answer that is neither 'restored' nor 'superseded' as "did not restore".
    for accepted in sorted(_CAPTURE_ANSWERS | {"restored", "superseded"}):
        assert accepted in code_literals, (
            f"job_worker.py no longer compares against the answer {accepted!r} in code; the "
            "migration still returns it"
        )
    worker_text = _JOB_WORKER.read_text(encoding="utf-8")
    assert "no_snapshot" in worker_text, (
        "job_worker.py no longer mentions the restore's 'no_snapshot' answer anywhere; the hook's "
        "ERROR text and docstring are the only record that the worker handles it"
    )


def test_every_basis_series_kind_is_snapshotted_and_restored() -> None:
    """A kind in ``_KIND_BY_BASIS`` that the snapshot does not cover would survive a hop-2 failure
    as hop 1's overwrite while everything else came back. Each kind must be a literal in BOTH
    functions' bodies (capture reads it, restore deletes and re-inserts it)."""
    sql = _migration_sql()
    kinds = set(_KIND_BY_BASIS.values())
    assert kinds, "_KIND_BY_BASIS is empty; the pin has nothing to check"
    for rpc_name in (CAPTURE_REFRESH_SNAPSHOT_RPC, RESTORE_REFRESH_SNAPSHOT_RPC):
        _params, body = _function(sql, rpc_name)
        uncovered = sorted(k for k in kinds if f"'{k}'" not in body)
        assert not uncovered, (
            f"{rpc_name} does not name the series kind(s) {uncovered} from _KIND_BY_BASIS in its "
            "body (comments stripped): a hop-2 failure would leave that kind as hop 1 wrote it"
        )


def test_the_four_founder_ruled_columns_are_captured_and_restored() -> None:
    """The ruling names four strategy_analytics columns. Each must be read by capture and written
    back by restore; a column added to the ruling or dropped from the SQL fails here."""
    sql = _migration_sql()
    for rpc_name in (CAPTURE_REFRESH_SNAPSHOT_RPC, RESTORE_REFRESH_SNAPSHOT_RPC):
        _params, body = _function(sql, rpc_name)
        missing = sorted(c for c in _SNAPSHOT_COLUMNS if c not in body)
        assert not missing, f"{rpc_name} never names the snapshotted column(s) {missing}"
    _params, restore_body = _function(sql, RESTORE_REFRESH_SNAPSHOT_RPC)
    # The restore must not widen to the columns the failed mark and the runner own.
    for owned_elsewhere in ("computation_status", "computed_at", "computing_started_at", "computation_error"):
        assert not re.search(
            r"\bSET\b[^;]*\b" + owned_elsewhere + r"\b\s*=", restore_body, flags=re.DOTALL
        ), (
            f"the restore now writes strategy_analytics.{owned_elsewhere}, which the failed mark "
            "and the runner's protected stamp own (it would fight both)"
        )
