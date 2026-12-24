"""Regression & schema tests for Layer 1 GOV.UK and ONS parsers."""

from __future__ import annotations

import itertools
import json
from datetime import date, timedelta
from pathlib import Path

import pyarrow.parquet as pq
import pytest

from ingestion.parse_govuk import (
    parse_plan2_interest_rates,
    parse_plan2_thresholds,
    parse_plan2_worked_examples,
)
from ingestion.parse_ons import parse_ons_series

REPO_ROOT = Path(__file__).resolve().parent.parent.parent
RAW_DIR = REPO_ROOT / "data" / "raw"
NORMALIZED_DIR = REPO_ROOT / "data" / "normalized"


@pytest.fixture(scope="module")
def raw_payloads() -> dict[str, dict]:
    keys = [
        "govuk_plan2_interest",
        "govuk_previous_thresholds",
        "govuk_repaying_guide",
        "ons_rpi_yoy",
        "ons_rpi_index",
        "ons_cpih_yoy",
        "ons_cpih_index",
        "ons_awe_yoy",
    ]
    out = {}
    for k in keys:
        p = RAW_DIR / f"{k}.json"
        assert p.exists(), f"Missing raw snapshot {p}; run ingestion first."
        out[k] = json.loads(p.read_text(encoding="utf-8"))
    return out


def test_thresholds_known_anchors_and_contiguity(raw_payloads: dict[str, dict]) -> None:
    rows = parse_plan2_thresholds(
        raw_payloads["govuk_previous_thresholds"],
        raw_payloads["govuk_repaying_guide"],
        raw_payloads["govuk_plan2_interest"],
    )
    assert len(rows) >= 7
    assert rows[0]["valid_from"] == date(2016, 4, 6)
    assert rows[0]["lower_threshold_gbp"] == 21000

    by_start = {r["valid_from"]: r for r in rows}
    assert by_start[date(2021, 4, 6)]["lower_threshold_gbp"] == 27295
    assert by_start[date(2025, 4, 6)]["lower_threshold_gbp"] == 28470
    assert by_start[date(2026, 4, 6)]["lower_threshold_gbp"] == 29385
    assert by_start[date(2026, 4, 6)]["upper_threshold_gbp"] == 52885
    assert by_start[date(2026, 4, 6)]["monthly_threshold_gbp"] == 2448

    # Verify zero gaps and zero overlaps across all threshold windows
    for prev, curr in itertools.pairwise(rows):
        assert prev["valid_to"] + timedelta(days=1) == curr["valid_from"], (
            f"Threshold gap/overlap between {prev['valid_to']} and {curr['valid_from']}"
        )


def test_interest_rates_known_anchors_and_contiguity(raw_payloads: dict[str, dict]) -> None:
    rows = parse_plan2_interest_rates(raw_payloads["govuk_plan2_interest"])
    assert len(rows) >= 25
    assert rows[0]["valid_from"] == date(2012, 9, 1)
    assert rows[0]["min_rate_pct"] == 3.6
    assert rows[0]["max_rate_pct"] == 6.6

    by_start = {r["valid_from"]: r for r in rows}
    # PMR flat cap era (Sep 2022)
    sep22 = by_start[date(2022, 9, 1)]
    assert sep22["is_pmr_capped"] is True
    assert sep22["pmr_cap_pct"] == 6.3
    assert sep22["min_rate_pct"] == 6.3
    assert sep22["max_rate_pct"] == 6.3

    # Peak PMR cap (Aug 2024)
    aug24 = by_start[date(2024, 8, 1)]
    assert aug24["pmr_cap_pct"] == 8.0

    # Active sliding-scale PMR cap (Sep 2026 – Aug 2027)
    sep26 = by_start[date(2026, 9, 1)]
    assert sep26["valid_to"] == date(2027, 8, 31)
    assert sep26["min_rate_pct"] == 4.1
    assert sep26["uncapped_max_rate_pct"] == 7.1
    assert sep26["pmr_cap_pct"] == 6.0
    assert sep26["max_rate_pct"] == 6.0

    # Verify zero gaps and zero overlaps from Sep 2012 onward
    for prev, curr in itertools.pairwise(rows):
        assert prev["valid_to"] + timedelta(days=1) == curr["valid_from"], (
            f"Interest gap/overlap between {prev['valid_to']} and {curr['valid_from']}"
        )


def test_worked_examples_parsed(raw_payloads: dict[str, dict]) -> None:
    examples = parse_plan2_worked_examples(raw_payloads["govuk_plan2_interest"])
    by_income = {e["annual_income_gbp"]: e for e in examples}
    assert by_income[29385]["applied_interest_rate_pct"] == 4.1
    assert by_income[35000]["applied_interest_rate_pct"] == 4.82
    assert by_income[40000]["applied_interest_rate_pct"] == 5.46
    assert by_income[45000]["uncapped_interest_rate_pct"] == 6.09
    assert by_income[45000]["applied_interest_rate_pct"] == 6.0
    assert by_income[52885]["uncapped_interest_rate_pct"] == 7.1
    assert by_income[52885]["applied_interest_rate_pct"] == 6.0


def test_ons_macro_series_known_march_rpi(raw_payloads: dict[str, dict]) -> None:
    rows = parse_ons_series(raw_payloads)
    rpi_yoy = {r["period_date"]: r["value"] for r in rows if r["series_id"] == "CZBH"}
    cpih_yoy = {r["period_date"]: r["value"] for r in rows if r["series_id"] == "L55O"}
    awe_yoy = {r["period_date"]: r["value"] for r in rows if r["series_id"] == "KAC3"}

    # Verify ONS March RPI matches GOV.UK Plan 2 base RPI rates
    assert rpi_yoy[date(2024, 3, 1)] == 4.3
    assert rpi_yoy[date(2025, 3, 1)] == 3.2
    assert rpi_yoy[date(2026, 3, 1)] == 4.1
    assert date(2026, 11, 1) in cpih_yoy
    assert len(awe_yoy) >= 250
    assert date(2026, 10, 1) in awe_yoy


def test_normalized_parquet_outputs_exist() -> None:
    for name in (
        "raw_govuk_plan2_thresholds.parquet",
        "raw_govuk_plan2_interest_rates.parquet",
        "raw_govuk_plan2_worked_examples.parquet",
        "raw_ons_macro_monthly.parquet",
    ):
        path = NORMALIZED_DIR / name
        assert path.exists(), f"Missing normalized Parquet output: {path}"
        table = pq.read_table(path)
        assert table.num_rows > 0
