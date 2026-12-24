"""Parser for official GOV.UK Plan 2 worked interest-rate examples (used for dbt reconciliation)."""

from __future__ import annotations

from datetime import date
from typing import Any

from bs4 import BeautifulSoup

from ingestion.govuk.common import (
    CAP_PCT_RE,
    DATE_RANGE_RE,
    GBP_RE,
    PCT_RE,
    clean_text,
    find_active_example_table,
    parse_gbp,
    parse_uk_date,
)
from ingestion.govuk.interest_rates import parse_plan2_interest_rates


def parse_plan2_worked_examples(
    interest_payload: dict[str, Any],
    fallback_as_of_date: date | None = None,
) -> list[dict[str, Any]]:
    """Parse GOV.UK's published Plan 2 income-to-interest worked examples for dbt reconciliation."""
    url = "https://www.gov.uk/guidance/how-interest-is-calculated-plan-2"
    soup = BeautifulSoup(interest_payload["details"]["body"], "html.parser")
    examples: list[dict[str, Any]] = []

    example_table = find_active_example_table(soup)
    if example_table is None:
        raise ValueError("Could not locate GOV.UK Plan 2 worked example table.")

    for tr in example_table.find_all("tr")[1:]:
        cells = [clean_text(c.get_text()) for c in tr.find_all(["td", "th"])]
        if len(cells) < 2 or not GBP_RE.search(cells[0]):
            continue
        income_gbp = parse_gbp(cells[0])
        pcts = [float(p) for p in PCT_RE.findall(cells[1])]
        if not pcts:
            raise ValueError(f"Could not parse interest rate from worked example cell: {cells[1]!r}")
        uncapped_pct = pcts[0]
        cap_match = CAP_PCT_RE.search(cells[1])
        applied_pct = float(cap_match.group(1)) if cap_match else uncapped_pct
        date_match = DATE_RANGE_RE.search(cells[1])
        as_of_date = parse_uk_date(date_match.group(1)) if date_match else None

        examples.append(
            {
                "plan_code": "plan_2",
                "income_label": cells[0],
                "annual_income_gbp": income_gbp,
                "uncapped_interest_rate_pct": uncapped_pct,
                "applied_interest_rate_pct": applied_pct,
                "is_capped": cap_match is not None,
                "as_of_date": as_of_date,
                "source_url": url,
            }
        )

    if not examples:
        raise ValueError("Zero GOV.UK Plan 2 worked examples parsed.")

    default_as_of = next((e["as_of_date"] for e in examples if e["as_of_date"] is not None), fallback_as_of_date)
    if default_as_of is None:
        rates = parse_plan2_interest_rates(interest_payload)
        default_as_of = rates[-1]["valid_from"]

    for ex in examples:
        if ex["as_of_date"] is None:
            ex["as_of_date"] = default_as_of

    examples.sort(key=lambda e: e["annual_income_gbp"])
    return examples
