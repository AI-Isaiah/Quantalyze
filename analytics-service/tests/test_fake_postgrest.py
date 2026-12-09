"""Self-test of the shared PostgREST fake against the real ``services.db.paginated_select``.

The fake is the ONE test double the matcher's paginated history read (D-05) runs on, so
it must page, cap and record reads the way PostgREST does. Each test pins a behavior a
later plan leans on: a fake that silently returned everything in one page would let a
truncated production read pass unnoticed.
"""

from __future__ import annotations

import random
from typing import Any

import pytest

from services.db import PaginatedSelectTruncated, paginated_select
from tests.fake_postgrest import FakeDb, FakeRead

ORDER = (("asof", False), ("id", False))


def _rows(n: int) -> list[dict[str, Any]]:
    """``n`` rows with a unique (asof, id) ordering key, shuffled so only ORDER BY can sort them."""
    rows = [{"id": i, "asof": f"2026-01-{(i % 28) + 1:02d}", "v": i} for i in range(n)]
    random.Random(7).shuffle(rows)
    return rows


def _range_calls(db: FakeDb) -> list[tuple[int, int]]:
    return [r.range for r in db.read_log if r.range is not None]


def test_three_pages_return_every_row_in_multi_key_order() -> None:
    db = FakeDb({"t": _rows(2500)})
    got = paginated_select(db.table("t").select("*"), order_by=ORDER)
    assert len(got) == 2500
    assert [(r["asof"], r["id"]) for r in got] == sorted((r["asof"], r["id"]) for r in got)
    assert _range_calls(db) == [(0, 999), (1000, 1999), (2000, 2999)]


def test_row_count_on_the_exact_boundary_returns_without_raising() -> None:
    db = FakeDb({"t": _rows(3000)})
    got = paginated_select(db.table("t").select("*"), order_by=ORDER, hard_cap_pages=3)
    assert len(got) == 3000


def test_one_row_past_the_cap_raises_truncated() -> None:
    db = FakeDb({"t": _rows(3001)})
    with pytest.raises(PaginatedSelectTruncated):
        paginated_select(db.table("t").select("*"), order_by=ORDER, hard_cap_pages=3)


def test_server_max_rows_beats_a_larger_limit() -> None:
    db = FakeDb({"t": _rows(5000)})
    db.max_rows = 1000
    got = db.table("t").select("*").limit(5000).execute().data
    assert len(got) == 1000


def test_max_rows_caps_a_range_page_too() -> None:
    """PostgREST truncates a range response at max_rows; a pager must see the short page, not extra rows."""
    db = FakeDb({"t": _rows(5000)})
    db.max_rows = 500
    got = db.table("t").select("*").order("id").range(0, 999).execute().data
    assert len(got) == 500


def test_order_keys_apply_in_call_order_first_key_most_significant() -> None:
    db = FakeDb(
        {
            "t": [
                {"id": 1, "asof": "2026-01-02"},
                {"id": 2, "asof": "2026-01-01"},
                {"id": 3, "asof": "2026-01-02"},
                {"id": 4, "asof": "2026-01-01"},
            ]
        }
    )
    got = db.table("t").order("asof", desc=True).order("id", desc=False).execute().data
    assert [r["id"] for r in got] == [1, 3, 2, 4]


def test_a_row_missing_an_order_key_sorts_first_and_never_raises() -> None:
    db = FakeDb({"t": [{"id": 2}, {"asof": "2026-01-01"}, {"id": 1}]})
    got = db.table("t").order("id").execute().data
    assert [r.get("id") for r in got] == [None, 1, 2]


def test_gte_keeps_rows_on_or_after_the_bound_and_is_logged() -> None:
    db = FakeDb(
        {
            "allocator_holdings": [
                {"allocator_id": "a", "asof": "2026-01-09"},
                {"allocator_id": "a", "asof": "2026-01-10"},
                {"allocator_id": "a", "asof": "2026-01-11"},
                {"allocator_id": "b", "asof": "2026-01-11"},
            ]
        }
    )
    q = (
        db.table("allocator_holdings")
        .select("*")
        .eq("allocator_id", "a")
        .gte("asof", "2026-01-10")
        .order("asof")
        .range(0, 9)
    )
    got = q.execute().data
    assert [r["asof"] for r in got] == ["2026-01-10", "2026-01-11"]
    read = db.read_log[-1]
    assert isinstance(read, FakeRead)
    assert read.table == "allocator_holdings"
    assert read.eq == (("allocator_id", "a"),)
    assert read.gte == (("asof", "2026-01-10"),)
    assert read.range == (0, 9)


def test_every_read_is_logged_not_only_the_last() -> None:
    """The tenant-filter assertion (T-167.1.1.1-04) needs EVERY page's filters, so the log must keep them all."""
    db = FakeDb({"t": [{**r, "allocator_id": "a"} for r in _rows(2500)]})
    paginated_select(db.table("t").eq("allocator_id", "a").select("*"), order_by=ORDER)
    assert len(db.read_log) == 3
    assert all(r.eq == (("allocator_id", "a"),) for r in db.read_log)


def test_compat_reads_view_is_a_two_tuple_that_unpacks_like_the_old_per_file_fake() -> None:
    db = FakeDb({"allocator_holdings": [{"allocator_id": "a", "asof": "2026-01-10"}]})
    db.table("allocator_holdings").eq("allocator_id", "a").gte("asof", "2026-01-10").execute()
    assert db.reads[-1] == ("allocator_holdings", [("allocator_id", "a")])
    assert len(db.reads) == len(db.read_log)
    for name, eqs in db.reads:
        assert name == "allocator_holdings"
        assert ("allocator_id", "a") in eqs


def test_in_filter_and_maybe_single() -> None:
    db = FakeDb({"t": [{"id": 1}, {"id": 2}, {"id": 3}]})
    assert [r["id"] for r in db.table("t").in_("id", [1, 3]).execute().data] == [1, 3]
    assert db.table("t").eq("id", 2).maybe_single().execute().data == {"id": 2}
    assert db.table("t").eq("id", 9).maybe_single().execute().data is None


def test_injected_error_fires_only_for_its_table() -> None:
    db = FakeDb({"allocator_equity_derived": [], "other": [{"id": 1}]})
    db.errors["allocator_equity_derived"] = RuntimeError("marker table unavailable")
    with pytest.raises(RuntimeError, match="marker table unavailable"):
        db.table("allocator_equity_derived").select("*").execute()
    assert db.table("other").select("*").execute().data == [{"id": 1}]


def test_returned_rows_are_copies() -> None:
    db = FakeDb({"t": [{"id": 1, "v": 1}]})
    db.table("t").execute().data[0]["v"] = 99
    assert db.tables["t"][0]["v"] == 1


# --- Phase 277: the filters the Python fix plans send, against PostgREST's 1000-row cap ---


def test_filtered_builder_drains_past_the_1000_row_ceiling_through_paginated_select() -> None:
    """The tracer: with max_rows = 1000 a ``gt`` / ``is_`` filtered read still returns EVERY match.

    The fake must filter BEFORE it ranges and caps, as PostgREST does. A fake that capped
    first would return fewer than the 1200 matches here and let a truncating fix pass.
    """
    rows = [
        {"id": i, "score": i, "disconnected_at": None if i % 5 else "2026-01-01"}
        for i in range(2500)
    ]
    db = FakeDb({"t": rows})
    db.max_rows = 1000
    want = [r["id"] for r in rows if r["score"] > 999 and r["disconnected_at"] is None]
    assert len(want) == 1200  # sanity: spans two pages, so a single capped read cannot satisfy it

    got = paginated_select(
        db.table("t").select("*").gt("score", 999).is_("disconnected_at", "null"),
        order_by=(("id", False),),
    )

    assert [r["id"] for r in got] == want
    assert _range_calls(db) == [(0, 999), (1000, 1999)]
    assert all(
        r.filters == (("gt", "score", 999), ("is", "disconnected_at", "null")) for r in db.read_log
    )


def test_is_null_keeps_none_rows_and_is_true_keeps_true_rows() -> None:
    db = FakeDb(
        {
            "t": [
                {"id": 1, "x": None},
                {"id": 2},  # missing key reads as NULL
                {"id": 3, "x": True},
                {"id": 4, "x": False},
                {"id": 5, "x": "a"},
            ]
        }
    )
    assert [r["id"] for r in db.table("t").is_("x", "null").execute().data] == [1, 2]
    assert [r["id"] for r in db.table("t").is_("x", True).execute().data] == [3]
    assert [r["id"] for r in db.table("t").is_("x", False).execute().data] == [4]


def test_gt_lt_lte_neq_filter_like_postgrest_and_a_null_never_passes() -> None:
    db = FakeDb({"t": [{"id": 1, "n": 1}, {"id": 2, "n": 2}, {"id": 3, "n": 3}, {"id": 4, "n": None}]})

    def ids(q: Any) -> list[int]:
        return [r["id"] for r in q.execute().data]

    assert ids(db.table("t").gt("n", 1)) == [2, 3]
    assert ids(db.table("t").lt("n", 3)) == [1, 2]
    assert ids(db.table("t").lte("n", 2)) == [1, 2]
    assert ids(db.table("t").neq("n", 2)) == [1, 3]  # the NULL row is excluded, as SQL's <> does


def test_filters_combine_with_eq_in_and_gte() -> None:
    db = FakeDb({"t": [{"id": i, "k": "a" if i % 2 else "b", "n": i} for i in range(10)]})
    got = db.table("t").eq("k", "a").in_("id", [1, 3, 5, 7]).gte("n", 3).lt("n", 7).execute().data
    assert [r["id"] for r in got] == [3, 5]


def test_not_in_not_is_and_not_eq_negate_and_drop_null_rows_where_sql_does() -> None:
    db = FakeDb(
        {
            "t": [
                {"id": 1, "x": "a"},
                {"id": 2, "x": "b"},
                {"id": 3, "x": "c"},
                {"id": 4, "x": None},
            ]
        }
    )

    def ids(q: Any) -> list[int]:
        return [r["id"] for r in q.execute().data]

    assert ids(db.table("t").not_.in_("x", ["a", "b"])) == [3]  # NOT (NULL IN ...) is NULL
    assert ids(db.table("t").not_.eq("x", "a")) == [2, 3]  # NOT (NULL = 'a') is NULL
    assert ids(db.table("t").not_.is_("x", "null")) == [1, 2, 3]
    assert ids(db.table("t").not_.is_("x", True)) == [1, 2, 3, 4]  # NOT (x IS TRUE) keeps NULL
    assert db.read_log[0].filters == (("not.in", "x", ("a", "b")),)


def test_like_matches_a_percent_wildcard_anchored_at_both_ends() -> None:
    db = FakeDb(
        {
            "t": [
                {"id": 1, "name": "p277-a"},
                {"id": 2, "name": "p277-"},
                {"id": 3, "name": "xp277-a"},
                {"id": 4, "name": "p277a"},
                {"id": 5, "name": None},
            ]
        }
    )
    got = db.table("t").like("name", "p277-%").execute().data
    assert [r["id"] for r in got] == [1, 2]  # anchored at both ends; the dash is literal


def test_filters_are_logged_in_call_order_and_a_plain_read_logs_none() -> None:
    db = FakeDb({"t": [{"id": 1}]})
    db.table("t").eq("id", 1).execute()
    assert db.read_log[-1].filters == ()
    db.table("t").neq("id", 2).not_.is_("id", "null").lte("id", 9).execute()
    assert db.read_log[-1].filters == (
        ("neq", "id", 2),
        ("not.is", "id", "null"),
        ("lte", "id", 9),
    )


def test_an_unsupported_is_operand_fails_loud() -> None:
    db = FakeDb({"t": [{"id": 1}]})
    with pytest.raises(ValueError, match="unsupported is_ operand"):
        db.table("t").is_("id", "maybe").execute()


def test_fakeread_positional_construction_and_equality_still_work_without_filters() -> None:
    """Existing tests build ``FakeRead(table, eq, gte, range)``; the new field must stay optional."""
    assert FakeRead("t", (), (), None) == FakeRead("t", (), (), None, ())


# --- Phase 277: count and head ---


def test_exact_count_is_the_filtered_total_before_range_limit_and_max_rows() -> None:
    """PostgREST's count is the Content-Range total: it ignores the page window and the row ceiling."""
    db = FakeDb({"t": [{"id": i, "keep": i % 2 == 0} for i in range(2500)]})
    db.max_rows = 1000

    res = db.table("t").select("id", count="exact").eq("keep", True).range(0, 9).execute()

    assert res.count == 1250
    assert len(res.data) == 10
    capped = db.table("t").select("id", count="exact").limit(5).execute()
    assert capped.count == 2500
    assert len(capped.data) == 5


def test_a_countmethod_member_is_accepted_like_its_string_value() -> None:
    from postgrest.types import CountMethod

    db = FakeDb({"t": [{"id": 1}, {"id": 2}]})
    assert db.table("t").select("id", count=CountMethod.exact).execute().count == 2
    assert db.read_log[-1].count == "exact"


def test_head_returns_no_rows_and_the_full_count() -> None:
    db = FakeDb({"t": [{"id": i, "n": i} for i in range(2500)]})
    db.max_rows = 1000
    res = db.table("t").select("id", count="exact", head=True).gt("n", 99).execute()
    assert res.data == []
    assert res.count == 2400
    assert db.read_log[-1].head is True


def test_no_count_asked_means_count_is_none_and_head_defaults_false() -> None:
    db = FakeDb({"t": [{"id": 1}]})
    res = db.table("t").select("*").execute()
    assert res.count is None
    assert db.read_log[-1].count is None
    assert db.read_log[-1].head is False


def test_a_count_with_no_matching_rows_is_zero_not_none() -> None:
    db = FakeDb({"t": [{"id": 1}]})
    assert db.table("t").select("id", count="exact").eq("id", 9).execute().count == 0


def test_only_exact_count_is_modelled_so_an_estimate_is_never_read_as_a_count() -> None:
    db = FakeDb({"t": [{"id": 1}]})
    for method in ("planned", "estimated"):
        with pytest.raises(ValueError, match="only count='exact'"):
            db.table("t").select("id", count=method)


def test_fakeread_count_and_head_are_defaulted_after_filters() -> None:
    assert FakeRead("t", (), (), None, (), None, False) == FakeRead("t", (), (), None)
