"""Test recordings use made-up account values.

A recording is safe when scrubbing it again changes nothing. That covers fields
nobody listed: in an account answer everything is replaced unless its field only
names a protocol state.
"""

from __future__ import annotations

import json
from pathlib import Path

import pytest
import yaml

from tests.conftest_vcr import is_private, scrub_cassette, scrub_private

_REPO = Path(__file__).resolve().parents[2]
_CASSETTES = sorted(
    p
    for root in (_REPO / "analytics-service/tests/cassettes", _REPO / "tests/cassettes")
    for p in root.rglob("*.y*ml")
)


def _cassette(body: object, path: str = "/v5/account/wallet-balance") -> dict:
    return {
        "interactions": [
            {
                "request": {"uri": f"https://api.bybit.com{path}"},
                "response": {"body": {"string": json.dumps(body)}},
            }
        ]
    }


def test_every_cassette_is_checked() -> None:
    assert len(_CASSETTES) >= 16
    happy = yaml.load(
        (_REPO / "analytics-service/tests/cassettes/okx/happy.yaml").read_text(encoding="utf-8"),
        Loader=yaml.CSafeLoader,
    )
    assert any(is_private(i["request"]["uri"]) for i in happy["interactions"])


@pytest.mark.parametrize("path", _CASSETTES, ids=lambda p: str(p.relative_to(_REPO)))
def test_committed_cassette_holds_only_made_up_account_values(path: Path) -> None:
    data = yaml.load(path.read_text(encoding="utf-8"), Loader=yaml.CSafeLoader)
    # Paths only: a failure here must not print the value it found.
    assert scrub_cassette(data) == []


@pytest.mark.parametrize(
    "field, value",
    [
        ("totalEquity", "4321.98"),
        ("parentUid", 123456789),
        ("id", "123456789"),
        ("note", "my label"),
        ("ips", ["203.0.113.7"]),
        ("fieldAddedTomorrow", "4321.98"),
        ("createdAt", "2020-02-03T04:05:06Z"),
        ("updatedTime", "1580702706000"),
        # A state field is kept only while it holds a state.
        ("retMsg", "origin_string[1580702706000abcDEF123456]"),
    ],
)
def test_a_planted_value_is_found_and_replaced(field: str, value: object) -> None:
    data = _cassette({"result": {"list": [{field: value}]}})
    assert scrub_cassette(data) == ["/v5/account/wallet-balance"]
    needle = value[0] if isinstance(value, list) else str(value)
    assert needle not in json.dumps(data)
    assert scrub_cassette(data) == []


def test_an_unknown_endpoint_counts_as_private() -> None:
    assert scrub_cassette(_cassette({"amount": "4321.98"}, "/v5/new/endpoint")) == ["/v5/new/endpoint"]


def test_public_answers_stay_as_recorded() -> None:
    assert scrub_cassette(_cassette({"minPrice": "0.10"}, "/v5/market/instruments-info")) == []


def test_shape_types_and_states_survive() -> None:
    before = {"retCode": 0, "retMsg": "OK", "ok": True, "none": None, "empty": "", "n": 5.5, "s": "5.5", "l": []}
    assert scrub_private(before) == {
        "retCode": 0, "retMsg": "OK", "ok": True, "none": None, "empty": "", "n": 1000, "s": "1000", "l": [],
    }


def test_an_unreadable_account_answer_fails() -> None:
    data = _cassette({})
    data["interactions"][0]["response"]["body"]["string"] = "<html>"
    with pytest.raises(ValueError):
        scrub_cassette(data)
