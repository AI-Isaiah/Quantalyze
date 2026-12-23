"""D-05 — every ``UPDATE`` on ``strategy_analytics`` in ``supabase/tests/`` must be
scoped to a block-local seeded id.

WHY this gate exists (Rule 9 — the WHY, not the WHAT)
-----------------------------------------------------
``supabase/tests/*.sql`` run against the ONE SHARED Supabase test project
(``qmnijlgmdhviwzwfyzlc``), concurrently with other PRs. An ``UPDATE`` on
``strategy_analytics`` whose ``WHERE`` clause is not bound to a strategy_id the
block itself seeded writes across OTHER tenants' rows — another PR's in-flight
fixture — mid-run. Those writes are invisible to the author (the surrounding
``ROLLBACK`` hides them from the *writer*, not from a concurrent *reader*) and
produce failures in a completely different test file.

`test_strategy_analytics_stuck_computing_reaper.sql` carried three such
statements until Phase 142.1 (D-05 / D-18). They were DELETED rather than
narrowed, and the gate's isolation is now BY CONSTRUCTION: it seeds its
must-be-reaped rows a century back so they outrank any plausible foreign row for
the deployed reaper's ``ORDER BY computing_started_at ASC … LIMIT 25`` budget.
This test is what stops the deleted pattern from growing back.

ONE RULE, no special cases
--------------------------
Every statement matching ``UPDATE (public.)?strategy_analytics`` must carry a
``strategy_id`` predicate bound to a **plpgsql identifier**::

    WHERE strategy_id = v_strat            -- reaper Part 4b
    WHERE strategy_id = strat              -- test_metrics_by_basis_write.sql
    WHERE strategy_id = strat_comp         -- test_wizard_composite_members.sql
    WHERE strategy_id = ANY (v_seeded)     -- a seeded array

There is deliberately **no accepted ``<> ALL (…)`` form and no staleness-conjunct
branch** — the neutralization shape no longer exists in the tree, so the gate has
no exception to carve out for it. ``<> ALL (v_seeded)`` is precisely the shape
that must FLAG.

⚠️ The optional-schema alternation is MANDATORY.
``test_metrics_by_basis_write.sql:68,71,74,83`` use the **unqualified**
``UPDATE strategy_analytics`` form and are correctly scoped today — proof the
unqualified form is live. A ``public.``-only pattern would let an unscoped
unqualified ``UPDATE`` added later walk straight through.

⚠️ Comments are stripped FIRST (S-1). The reaper gate's own header quotes the
deleted neutralizing ``UPDATE`` verbatim so a future reader knows what was
removed; a naive whole-file regex would flag that prose.

Pure-stdlib, I/O-free apart from reading repo files. No DB, no ccxt.
"""

from __future__ import annotations

import re
from pathlib import Path

# analytics-service/tests/ -> repo root is parents[2].
_REPO_ROOT = Path(__file__).resolve().parents[2]
_SQL_TESTS_DIR = _REPO_ROOT / "supabase" / "tests"

_LINE_COMMENT_RE = re.compile(r"--[^\n]*")
_WS_RE = re.compile(r"\s+")

# A whole UPDATE statement on strategy_analytics, qualified or not, up to its
# terminating semicolon. Comments are stripped before this runs, so the only
# semicolons left are real statement terminators.
_UPDATE_RE = re.compile(
    r"UPDATE\s+(?:public\.)?strategy_analytics\b[^;]*;",
    re.IGNORECASE,
)

# The ONE accepted scoping form: strategy_id compared for EQUALITY against a
# bare plpgsql identifier, or membership in a bare identifier array.
# `ANY`/`ALL` are excluded from the bare-identifier branch so that
# `= ANY (SELECT …)` (not a block-local seeded array) does not sneak through as
# if `ANY` were the variable name.
_SCOPED_RE = re.compile(
    r"strategy_id\s*=\s*(?:"
    r"ANY\s*\(\s*[A-Za-z_][A-Za-z0-9_]*\s*\)"
    r"|(?!ANY\b)(?!ALL\b)[A-Za-z_][A-Za-z0-9_]*"
    r")",
    re.IGNORECASE,
)

# ---------------------------------------------------------------------------
# Anti-vacuity pin (S-2). Re-derived against the real tree at Phase 142.1 wave 2.
#
# Without this, the gate passes trivially if the extraction regex silently stops
# matching (a rename, a reformat, a bad edit to _UPDATE_RE) — "no violations"
# and "nothing scanned" look identical from the outside.
#
# ⚠️ These counts are EXPECTED TO MOVE, and each move belongs in the SAME commit
# as the SQL edit that causes it — that is the pin doing its job, not churn:
#   * plan 142.1-05's Part-4 retrofit DELETED the reaper file's last remaining
#     strategy_analytics UPDATE (the SC-2b sentinel is now seeded at INSERT,
#     because migration
#     20260803120000_strategy_analytics_stamp_trigger_null_stamp_clock_start.sql
#     coerces the stamp on any UPDATE of an already-computing row) -> reaper 1 -> 0
#   * plan 142.1-08's Part 6 (the G1 trigger sentinel) added three scoped driver
#     UPDATEs — 6a never-advance, 6b clock-start closure, 6c exit-clear — each
#     bound to a strategy_id that block seeded    -> reaper 0 -> 3 (DONE)
#   * Phase 161.1 plan 01 added supabase/tests/test_ledger_refresh_staleness.sql
#     with two scoped driver UPDATEs: arm A advances `computed_at` on its own
#     seeded strategy to prove the freshness verdict does NOT follow it, and arm
#     C flips `computation_status` on a second seeded strategy to prove a
#     fresh-but-failed row reads stale. Both are `WHERE strategy_id = <seeded
#     identifier>`, so the D-05 rule itself is satisfied; only this pin needed
#     the new key                                 -> (absent) -> 2
#     ⚠️ Recorded one wave late. The map belongs in the SAME commit as the SQL
#     edit — plan 01 shipped the file without it, and the pin did exactly what it
#     is for by going red until someone looked.
#   * Phase 161.1 also added supabase/tests/test_sync_status_marked_refresh_
#     protected.sql, with SIX scoped driver UPDATEs, and that key was MISSED
#     entirely — the same commit that recorded the staleness file. Phase 164.2
#     plan 06 then took it to 8 (the two new provenance CASE arms, ARM M2/M3) and
#     plan 07 added supabase/tests/test_sync_status_curated_sentence_survives.sql
#     with THREE, so by 2026-09-06 the pin was two generations stale
#                                                  -> (absent) -> 8, (absent) -> 3
#     ⚠️ MEASURED at plan 08, not inferred: a plain `grep -c 'UPDATE
#     strategy_analytics'` over each file returns 8 and 3, matching what the
#     scanner extracts — so the counts moved because the SQL moved, not because
#     _UPDATE_RE started over- or under-matching. D-05 itself
#     (test_every_strategy_analytics_update_in_sql_tests_is_seed_scoped) was
#     GREEN throughout: every one of these eleven UPDATEs is already bound to a
#     block-local seeded strategy_id. It was only this anti-vacuity pin that was
#     red, and it stayed red across three plans — which is the cost of recording
#     it late, stated here rather than quietly corrected.
#   * Phase 164.5.2.1 added supabase/tests/test_sync_status_bridge_residues.sql
#     with FIVE scoped driver UPDATEs and again shipped it without this key; the
#     164.5.2.1 review-fix round found the pin red at its own base commit and
#     recorded it                                  -> (absent) -> 5
#   * Phase 167.1.2.2.2 (TRADESYNC) added
#     supabase/tests/test_strategy_analytics_trade_fetch_provenance.sql with SIX
#     seed-scoped UPDATEs and its census plan missed this key; PR-A's CI python
#     job found the pin red                        -> (absent) -> 6
#   * Phase 164.6.8 (OUTAGEALERT) added supabase/tests/test_ops_staleness_check.sql
#     (14 arms). MEASURED 2026-10-13: it carries ZERO strategy_analytics UPDATEs
#     (its only UPDATEs target public.system_settings), so it is correctly ABSENT
#     from the map below, and adding a `: 0` entry would fail the comparison (see
#     the next paragraph). Recorded so the next reader does not repeat the
#     "missed key" search that TRADESYNC's plan sent a census planner on.
#
#   * Phase 167.1.2.2.2.1 (OKXHISTORY) added supabase/tests/test_okx_archive_rebuild.sql
#     with ONE seed-scoped UPDATE (computed_at on the arm's own strategy_id); its census
#     plan missed this key and the wave-2 post-merge gate found the pin red
#                                                  -> (absent) -> 1
#
#   * Phase 186 (DERIVEGAPS fix round 2, D-11) added arms P1..P9 to
#     supabase/tests/test_sync_status_marked_refresh_protected.sql. Eight of them each carry
#     ONE seed-scoped UPDATE (the writer sentence and provenance on the arm's own
#     strategy_id, `WHERE strategy_id = s_p`)          -> 8 -> 16
#
#   * Phase 186 (DERIVEGAPS fix round 3, R3-02) added arm P10 (a second consecutive refusal),
#     which seeds the writer sentence and provenance twice, once per refusal, on its own
#     strategy_id                                       -> 16 -> 18
#
#   * Phase 186 (DERIVEGAPS fix round 3, R3-04) added arm P11 (a refusal on a job a user's Sync
#     now took over), one such UPDATE                  -> 18 -> 19
#
#   * Phase 194 (FIGURETRUTH, plan 20) added arms 7 to 12 to
#     supabase/tests/test_get_verified_cohort_rank_gate.sql. Five scoped UPDATEs: four anti-vacuity
#     steps that change ONLY the record of the arm's own seeded row (`WHERE strategy_id = v_id` or
#     `v_id2`, in arms 7, 8, 10 and 11) and one in the pg_temp retire helper that fails the rows an
#     arm seeded (`WHERE strategy_id = ANY (p_ids)`)  -> 1 -> 6
#
#   * Phase 194 (FIGURETRUTH, review round 1 fix, D-18) added arms 13 and 14. One scoped UPDATE:
#     arm 14's anti-vacuity step that lengthens ONLY the ten short rows' record
#     (`WHERE strategy_id = ANY (v_short)`, the ids that arm itself seeded)  -> 6 -> 7
#
#   * Phase 194.2 (FIGURERESIDUALS, plan 03, D-01) rewrote arm 12 and added arms 15 to 18. Five scoped
#     UPDATEs, each an anti-vacuity step that repairs ONLY the date that left the arm's own seeded
#     row(s) out of the cohort: arm 12 (`WHERE strategy_id = ANY (v_seeded)`, the three rows it seeded)
#     and arms 15, 16, 17 and 18 (`WHERE strategy_id = v_id`)  -> 7 -> 12
#
#   * Phase 227 (JOBLEDGER, plan 10) counted the NEW gate test_reset_stalled_bridge_provenance.sql, added by
#     plan 02: two scoped UPDATEs (arms B1 and B4, each `WHERE strategy_id = s`, the second attempt's own
#     curated-sentence re-stamp on the one strategy that arm seeded)  -> new key, 2. MEASURED: this test read
#     `Left contains 1 more item: {'test_reset_stalled_bridge_provenance.sql': 2}` on the phase branch.
#
#   * Phase 248 (SQLGATES2, plan 02) added arms 8, 8b, 9 and 9b to
#     supabase/tests/test_strategy_analytics_trade_fetch_provenance.sql. Five scoped UPDATEs, each
#     `WHERE strategy_id = <seeded identifier>`: arms 8 and 8b (one each, `v_sid7`), arm 9
#     (`v_sid9b`), and arm 9b as TWO statements (`v_sid9a`, `v_sid9c`; one `IN (...)` was refused by
#     the scanner)                                    -> 6 -> 11
#
# ⚠️ A count of ZERO is expressed by ABSENCE, not by an explicit `: 0` entry.
# `actual` below is built with a truthiness filter, so a file with no matches
# never appears in it and an explicit `: 0` here would fail the comparison. The
# gate is unweakened: if a file with no UPDATE today regains one, `actual` gains
# a key this map does not have and the assertion still fires.
# ---------------------------------------------------------------------------
_EXPECTED_MATCH_COUNTS: dict[str, int] = {
    "test_bridge_outcome_deltas_derived.sql": 1,  # Phase 309: bd_grow_series lengthens the series of one outcome the arm seeded, WHERE strategy_id = v_s
    "test_deadleftovers_drop.sql": 1,  # Phase 224 INT-01 arm C3: the migration's exact-match UPDATE plus AND strategy_id = ANY (v_seeded)
    "test_get_verified_cohort_rank_gate.sql": 12,
    "test_ledger_refresh_staleness.sql": 2,
    "test_metrics_by_basis_write.sql": 4,
    "test_okx_archive_rebuild.sql": 1,
    "test_refresh_snapshot_capture_restore.sql": 5,  # Phase 269 plan 01 (DEBT-10): four overwrite simulations (three hop-1, one newer-success for the review CR-01 SUPERSEDED arm), each WHERE strategy_id = a block-local seeded id (v_strat, v_strat_b, v_strat_d, v_strat_s), plus (migration-review fix) the one in the pg_temp.rs_prepared helper, WHERE strategy_id = its own seeded v_s, which the five in-flight arms share; census moved in plan 06, again in the CR-01 fix, and again in the migration-review fix (4 -> 5)
    "test_reset_stalled_bridge_provenance.sql": 2,
    "test_strategy_analytics_stuck_computing_reaper.sql": 3,
    "test_strategy_analytics_trade_fetch_provenance.sql": 11,
    "test_strategy_analytics_unit_segments.sql": 4,  # Phase 256 plan 02: object accept, array refuse, scalar loop and NULL arms, each WHERE strategy_id = v_sid
    "test_sync_status_bridge_residues.sql": 5,
    "test_sync_status_curated_sentence_survives.sql": 3,
    "test_sync_status_marked_refresh_protected.sql": 19,
    "test_wizard_composite_members.sql": 2,
}


def _strip_comments(sql: str) -> str:
    """Strip SQL line comments. MANDATORY before any pattern scan (S-1)."""
    return _LINE_COMMENT_RE.sub("", sql)


def _update_statements(sql: str) -> list[str]:
    """Every strategy_analytics UPDATE statement in `sql`, comments stripped and
    whitespace collapsed."""
    return [
        _WS_RE.sub(" ", stmt).strip()
        for stmt in _UPDATE_RE.findall(_strip_comments(sql))
    ]


def _unscoped_updates(sql: str) -> list[str]:
    """Every strategy_analytics UPDATE in `sql` that is NOT bound to a
    block-local seeded strategy_id."""
    return [stmt for stmt in _update_statements(sql) if not _SCOPED_RE.search(stmt)]


def _sql_test_files() -> list[Path]:
    return sorted(_SQL_TESTS_DIR.glob("test_*.sql"))


def test_every_strategy_analytics_update_in_sql_tests_is_seed_scoped() -> None:
    """D-05: no cross-tenant write may exist in supabase/tests/."""
    violations: list[str] = []
    for path in _sql_test_files():
        for stmt in _unscoped_updates(path.read_text()):
            violations.append(f"{path.relative_to(_REPO_ROOT)}: {stmt}")

    assert not violations, (
        "D-05 VIOLATION — UPDATE on strategy_analytics in supabase/tests/ whose "
        "strategy_id predicate is not bound to a block-local seeded identifier. "
        "These files run against the SHARED test project concurrently with other "
        "PRs; an unscoped UPDATE writes across another PR's fixture mid-run and "
        "surfaces as a failure somewhere else entirely. Scope it to a strategy_id "
        "this block seeded (`= v_strat` / `= ANY (v_seeded)`). ⛔ `<> ALL (v_seeded)` "
        "is NOT an accepted form — Phase 142.1 (D-18) deleted the three "
        "neutralizing UPDATEs that used it and replaced them with "
        "isolation-by-construction (century-old seeds + seeded-set assertions). "
        "Offenders:\n  " + "\n  ".join(violations)
    )


def test_scanner_is_not_vacuous() -> None:
    """S-2: pin the per-file match counts so a silently-broken extraction cannot
    masquerade as a clean tree."""
    actual = {
        path.name: len(_update_statements(path.read_text()))
        for path in _sql_test_files()
    }
    actual = {name: count for name, count in actual.items() if count}

    assert actual == _EXPECTED_MATCH_COUNTS, (
        "D-05 anti-vacuity pin drifted. Either a supabase/tests file gained or "
        "lost a strategy_analytics UPDATE (update _EXPECTED_MATCH_COUNTS in the "
        "SAME commit as the SQL edit — see the comment above the map), or the "
        "extraction regex stopped matching and this gate is now green over "
        "nothing.\n"
        f"  expected: {_EXPECTED_MATCH_COUNTS}\n"
        f"  actual:   {actual}"
    )


def test_scanner_self_test_five_polarities() -> None:
    """The gate's green must be falsifiable WITHOUT touching repo files.

    Drives both directions on synthetic in-memory SQL, including the exact
    neutralization shape D-18 deleted.
    """
    # 1. unscoped, SCHEMA-QUALIFIED -> flagged
    assert _unscoped_updates(
        "UPDATE public.strategy_analytics SET computation_error = NULL;"
    ), "an unscoped schema-qualified UPDATE must be flagged"

    # 2. unscoped, UNQUALIFIED -> flagged (test_metrics_by_basis_write.sql proves
    #    the unqualified form is live in the tree)
    assert _unscoped_updates(
        "UPDATE strategy_analytics SET computation_error = NULL;"
    ), "an unscoped UNQUALIFIED UPDATE must be flagged"

    # 3. scoped to a single seeded id -> passes
    assert not _unscoped_updates(
        "UPDATE public.strategy_analytics SET computing_started_at = v_sentinel "
        "WHERE strategy_id = v_strat;"
    ), "`= v_strat` is the accepted block-local form"

    # 4. scoped to a seeded array -> passes
    assert not _unscoped_updates(
        "UPDATE strategy_analytics SET computation_status = 'failed' "
        "WHERE strategy_id = ANY (v_seeded);"
    ), "`= ANY (v_seeded)` is the accepted block-local form"

    # 5. the DELETED neutralization shape -> flagged. It was legal-looking, ran
    #    green for a whole phase, and wrote across every other tenant's rows.
    assert _unscoped_updates(
        "UPDATE public.strategy_analytics SET computing_started_at = NULL "
        "WHERE computation_status = 'computing' AND strategy_id <> ALL (v_seeded);"
    ), "`<> ALL (v_seeded)` is the neutralization shape D-18 deleted — it must FLAG"


def test_comments_are_stripped_before_scanning() -> None:
    """The reaper gate's header quotes the deleted neutralizing UPDATE verbatim so
    future readers know what was removed. Prose must never be scanned."""
    commented = (
        "-- UPDATE public.strategy_analytics SET computing_started_at = NULL\n"
        "--  WHERE computation_status = 'computing' AND strategy_id <> ALL (v_seeded);\n"
    )
    assert not _update_statements(commented), (
        "comments must be stripped FIRST (S-1) — the reaper gate documents the "
        "deleted pattern in its header and would otherwise flag itself"
    )
