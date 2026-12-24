"""Regression, invariant, and adversarial unit tests for Layer 1 GOV.UK and ONS parsers."""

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


def test_thresholds_historical_anchors_and_rollover_safe_invariants(raw_payloads: dict[str, dict]) -> None:
    rows = parse_plan2_thresholds(
        raw_payloads["govuk_previous_thresholds"],
        raw_payloads["govuk_repaying_guide"],
        raw_payloads["govuk_plan2_interest"],
    )
    assert len(rows) >= 7
    assert rows[0]["valid_from"] == date(2016, 4, 6)
    assert rows[0]["lower_threshold_gbp"] == 21000

    # Immutable historical anchors (will never mutate on future April rollovers)
    by_start = {r["valid_from"]: r for r in rows}
    assert by_start[date(2021, 4, 6)]["lower_threshold_gbp"] == 27295
    assert by_start[date(2025, 4, 6)]["lower_threshold_gbp"] == 28470
    assert by_start[date(2026, 4, 6)]["lower_threshold_gbp"] == 29385

    # Active window tested via rollover-safe structural invariants (never breaks on Apr 6)
    active = rows[-1]
    assert active["lower_threshold_gbp"] >= 29385
    assert active["upper_threshold_gbp"] is not None
    assert active["upper_threshold_gbp"] > active["lower_threshold_gbp"]
    assert active["monthly_threshold_gbp"] == active["lower_threshold_gbp"] // 12

    for prev, curr in itertools.pairwise(rows):
        assert prev["valid_to"] + timedelta(days=1) == curr["valid_from"], (
            f"Threshold gap/overlap between {prev['valid_to']} and {curr['valid_from']}"
        )


def test_interest_rates_historical_anchors_and_contiguity(raw_payloads: dict[str, dict]) -> None:
    rows = parse_plan2_interest_rates(raw_payloads["govuk_plan2_interest"])
    assert len(rows) >= 25
    assert rows[0]["valid_from"] == date(2012, 9, 1)
    assert rows[0]["min_rate_pct"] == 3.6
    assert rows[0]["max_rate_pct"] == 6.6

    by_start = {r["valid_from"]: r for r in rows}
    sep22 = by_start[date(2022, 9, 1)]
    assert sep22["is_pmr_capped"] is True
    assert sep22["pmr_cap_pct"] == 6.3
    assert sep22["min_rate_pct"] == 6.3
    assert sep22["max_rate_pct"] == 6.3

    aug24 = by_start[date(2024, 8, 1)]
    assert aug24["pmr_cap_pct"] == 8.0

    # Active window structural invariants
    active = rows[-1]
    assert active["valid_to"] > active["valid_from"]
    assert 0.0 <= active["min_rate_pct"] <= active["max_rate_pct"]
    if active["is_pmr_capped"]:
        assert active["pmr_cap_pct"] is not None
        assert active["max_rate_pct"] <= active["uncapped_max_rate_pct"]

    for prev, curr in itertools.pairwise(rows):
        assert prev["valid_to"] + timedelta(days=1) == curr["valid_from"], (
            f"Interest gap/overlap between {prev['valid_to']} and {curr['valid_from']}"
        )


def test_worked_examples_rollover_safe_invariants(raw_payloads: dict[str, dict]) -> None:
    rates = parse_plan2_interest_rates(raw_payloads["govuk_plan2_interest"])
    examples = parse_plan2_worked_examples(
        raw_payloads["govuk_plan2_interest"],
        fallback_as_of_date=rates[-1]["valid_from"],
    )
    assert len(examples) >= 3
    # Strictly monotonic incomes, non-null as_of_date, and applied <= uncapped
    incomes = [e["annual_income_gbp"] for e in examples]
    assert incomes == sorted(set(incomes))
    for ex in examples:
        assert ex["as_of_date"] is not None
        assert ex["applied_interest_rate_pct"] <= ex["uncapped_interest_rate_pct"]


def test_ons_macro_series_all_five_series_and_march_rpi(raw_payloads: dict[str, dict]) -> None:
    rows = parse_ons_series(raw_payloads)
    by_series: dict[str, dict[date, float]] = {}
    for r in rows:
        by_series.setdefault(r["series_id"], {})[r["period_date"]] = r["value"]

    assert set(by_series.keys()) == {"CZBH", "CHAW", "L55O", "L522", "KAC3"}
    assert by_series["CZBH"][date(2024, 3, 1)] == 4.3
    assert by_series["CZBH"][date(2025, 3, 1)] == 3.2
    assert by_series["CZBH"][date(2026, 3, 1)] == 4.1
    assert len(by_series["CHAW"]) >= 400
    assert len(by_series["L522"]) >= 400
    assert len(by_series["KAC3"]) >= 240


def test_adversarial_uncapped_year_and_jan_aug_cap_lift() -> None:
    """Synthetic fixture verifying uncapped years never emit as_of_date=None and Jan–Aug cap lifts end Aug same year."""
    synthetic_html = """
    <table>
      <tr><th>Your annual income</th><th>Your total interest rate</th></tr>
      <tr><td>£29,385 or less</td><td>3.2%</td></tr>
      <tr><td>£52,885 or more</td><td>6.2%</td></tr>
    </table>
    <table>
      <tr><th>Date</th><th>Interest rate</th><th>Interest rate type</th></tr>
      <tr><td>1 September 2026 to 28 February 2027</td><td>5.5%</td><td>Interest cap</td></tr>
    </table>
    """
    payload = {"public_updated_at": "2027-03-01T09:00:00Z", "details": {"body": synthetic_html}}
    rates = parse_plan2_interest_rates(payload)
    assert rates[-1]["valid_from"] == date(2027, 3, 1)
    assert rates[-1]["valid_to"] == date(2027, 8, 31)  # NOT 2028-08-31!
    assert rates[-1]["is_pmr_capped"] is False

    examples = parse_plan2_worked_examples(payload, fallback_as_of_date=rates[-1]["valid_from"])
    assert all(ex["as_of_date"] == date(2027, 3, 1) for ex in examples)


def test_adversarial_ons_missing_markers_and_cdid_mismatch() -> None:
    """Synthetic fixture verifying ONS status markers ('..', ':') are skipped and CDID mismatches raise."""
    base_months = [{"year": str(1990 + i // 12), "month": date(2000, (i % 12) + 1, 1).strftime("%B"), "value": "2.5"} for i in range(420)]
    base_months.append({"year": "2026", "month": "December", "value": ".."})
    payloads = {
        "ons_rpi_yoy": {"description": {"cdid": "CZBH", "title": "RPI"}, "months": base_months},
        "ons_rpi_index": {"description": {"cdid": "CHAW", "title": "RPI idx"}, "months": base_months},
        "ons_cpih_yoy": {"description": {"cdid": "L55O", "title": "CPIH"}, "months": base_months},
        "ons_cpih_index": {"description": {"cdid": "L522", "title": "CPIH idx"}, "months": base_months},
        "ons_awe_yoy": {"description": {"cdid": "KAC3", "title": "AWE"}, "months": base_months[:260]},
    }
    rows = parse_ons_series(payloads)
    assert len(rows) == 420 * 4 + 260

    payloads["ons_awe_yoy"]["description"]["cdid"] = "WRONG"
    with pytest.raises(ValueError, match="CDID mismatch"):
        parse_ons_series(payloads)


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
