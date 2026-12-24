"""Phase 315: a number in a CSV is read one way or refused, and a refusal names its cell.

The expected figures are worked out by hand from the cells, not taken from the code. The
cases come from the live test of 2026-12-23 (92 files), where "0,8%" was read as 8%, a NAV
of 998,44 as 99844.
"""
from __future__ import annotations

import time
from typing import Any

import pandas as pd
import pytest

from services.csv_validator import validate_csv


def _file(column: str, cells: list[str], days: list[str] | None = None) -> bytes:
    dates = days or list(pd.bdate_range("2024-01-01", periods=len(cells)).strftime("%Y-%m-%d"))
    return (f"date,{column}\n" + "".join(f'{d},"{c}"\n' for d, c in zip(dates, cells))).encode()


def _nav(cells: list[str], days: list[str] | None = None) -> dict[str, Any]:
    return validate_csv(_file("nav", cells, days), "daily_nav")


def _returns(cells: list[str]) -> dict[str, Any]:
    return validate_csv(_file("daily_return", cells), "daily_returns")


def _series(result: dict[str, Any]) -> list[float]:
    assert result["ok"] is True, result["errors"]
    return [row["daily_return"] for row in result["daily_returns_series"]]


# --- commas -----------------------------------------------------------------------------


def test_a_percent_file_with_decimal_commas_is_not_ten_times_too_high() -> None:
    assert _series(_returns(["0,8%", "-0,2%", "1,25%"])) == pytest.approx([0.008, -0.002, 0.0125])


def test_a_nav_with_decimal_commas_keeps_its_size() -> None:
    # 1000 to 998.44 is -0.156%; 998.44 to 1008.4244 is +1%.
    assert _series(_nav(["1000", "998,44", "1008,4244"])) == pytest.approx([-0.00156, 0.01])


def test_a_comma_with_three_digits_follows_what_the_other_cells_prove() -> None:
    # "0,5" proves the decimal comma, so "1,234" is 1.234%.
    assert _series(_returns(["0,5%", "1,234%"])) == pytest.approx([0.005, 0.01234])
    # "1,000.50" proves the thousands separator, so "1,010" is 1010.
    assert _series(_nav(["1,000.50", "1,010"])) == pytest.approx([1010 / 1000.5 - 1])


@pytest.mark.parametrize(
    ("cells", "row", "value"),
    [
        (["1,000.50", "998,44"], 2, "998,44"),  # two meanings in one file
        (["1000", "1,2,3"], 2, "1,2,3"),  # neither meaning
    ],
)
def test_a_comma_that_proves_nothing_is_refused_with_its_row(
    cells: list[str], row: int, value: str
) -> None:
    result = _nav(cells)
    assert result["ok"] is False
    assert [(e["rule"], e["row"]) for e in result["errors"]] == [("number_format_unclear", row)]
    assert value in result["errors"][0]["message"]


def test_a_return_whose_comma_no_cell_settles_is_refused() -> None:
    # 1.234% or 1234%: no cell says which.
    result = _returns(["1,234%", "1,250%"])
    assert [(e["rule"], e["row"]) for e in result["errors"]] == [("number_format_unclear", 1)]
    assert "1,234%" in result["errors"][0]["message"]


def test_a_nav_in_thousands_is_read_as_before() -> None:
    # 100,000 to 101,000 is +1%, whichever way the comma is meant; 998 to 1,002 needs thousands.
    assert _series(_nav(["100,000", "101,000"])) == pytest.approx([0.01])
    assert _series(_nav(["998", "1,002"])) == pytest.approx([4 / 998])
    # Indian grouping: ten lakh to ten lakh five thousand is +0.5%.
    assert _series(_nav(["10,00,000", "10,05,000"])) == pytest.approx([0.005])


# --- NAV and dates ----------------------------------------------------------------------


def test_a_nav_of_zero_is_refused_at_its_row() -> None:
    result = _nav(["1000", "1010", "0", "1020"])
    assert result["ok"] is False
    assert [(e["rule"], e["row"], e["column"], e["value"]) for e in result["errors"]] == [
        ("nav_non_zero", 3, "nav", "0")
    ]


@pytest.mark.parametrize(
    ("days", "row", "value"),
    [
        (["2024-01-02", "2024-01-03", "2024-01-03"], 3, "2024-01-03"),
        (["2024-01-04", "2024-01-03", "2024-01-05"], 2, "2024-01-03"),
    ],
)
def test_a_date_out_of_order_or_repeated_names_its_row(
    days: list[str], row: int, value: str
) -> None:
    result = _nav(["1000", "1010", "1020"], days)
    assert [(e["rule"], e["row"], e["value"]) for e in result["errors"]] == [
        ("monotonic_dates", row, value)
    ]


# --- what a refusal may show ------------------------------------------------------------


def test_text_in_a_number_column_is_refused_without_being_repeated() -> None:
    result = _returns(["0.01", "Jane Doe", "0.02"])
    assert result["ok"] is False
    assert "Jane" not in str(result["errors"])
    assert all("value" not in e for e in result["errors"])


def test_a_semicolon_file_is_told_so() -> None:
    result = validate_csv(b"date;nav\n2024-01-01;998,44\n2024-01-02;1000,00\n", "daily_nav")
    assert result["ok"] is False
    assert "semicolons" in result["errors"][0]["message"]


# --- the unit ---------------------------------------------------------------------------


def test_a_decimal_reading_that_could_never_be_saved_is_not_proposed() -> None:
    """Quiet percent file with one day of 12%: as decimals that day is +1,200%, above the
    1,000% the last step accepts, so the file is proposed as percent."""
    result = _returns(["0.2", "-0.1", "0.3", "12", "0.1"])
    assert result["preview"]["return_unit"] == "percent"
    assert max(_series(result)) == pytest.approx(0.12)


def test_an_unreadable_date_is_shown_as_written_never_as_our_placeholder() -> None:
    raw = "date,daily_return\n13/01/2024,0.01\n14/01/2024,0.02\n99/99/2024,0.01\n16/01/2024,0.02\n"
    errors = validate_csv(raw.encode(), "daily_returns")["errors"]
    # pandera reports the cell under two rules; both must show what was written.
    assert {(e["row"], e.get("value")) for e in errors if e.get("column") == "date"} == {(3, "99/99/2024")}


def test_signed_returns_above_50_percent_a_day_are_refused_not_divided_again() -> None:
    # 60% is 0.6. Divided a second time it was stored as 0.006, 100 times too small.
    result = _returns(["60%", "-70%", "90%"] * 10)
    assert [e["rule"] for e in result["errors"]] == ["daily_return_dollar_form_sentinel"]


def test_a_blank_cell_does_not_make_a_decimal_comma_unclear() -> None:
    result = _nav(["998,44", "999,10", ""])
    assert result["ok"] is False
    assert [(e["row"], e["column"]) for e in result["errors"]] == [(3, "nav")]


@pytest.mark.parametrize(
    "cell", ["1" + " " * 2000 + "x", "-" + " " * 200 + "x"], ids=["after", "before"]
)
def test_a_long_blank_stretch_in_a_number_is_refused_at_once(cell: str) -> None:
    start = time.perf_counter()
    result = _nav(["1000", cell, "1010"])
    assert time.perf_counter() - start < 2
    assert result["ok"] is False


def test_spaces_inside_a_number_cell_are_still_accepted() -> None:
    assert _series(_nav([" $ 1,000.50 ", "$" + " " * 50 + "1,010.505"])) == pytest.approx([0.01])


def test_the_row_limit_is_checked_before_the_numbers_are_read() -> None:
    result = _nav(["12,3,4"] * 5001)
    assert [e["rule"] for e in result["errors"]] == ["too_many_rows"]
