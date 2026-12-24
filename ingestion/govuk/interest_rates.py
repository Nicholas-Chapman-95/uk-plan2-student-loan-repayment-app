"""Parser for official GOV.UK historical and active Plan 2 interest rates & PMR caps."""

from __future__ import annotations

from datetime import date, timedelta
from typing import Any

from bs4 import BeautifulSoup

from ingestion.govuk.common import (
    CAP_PCT_RE,
    DATE_RANGE_RE,
    GBP_RE,
    PCT_RE,
    clean_text,
    find_active_example_table,
    parse_date_range,
    parse_gbp,
    parse_uk_date,
)


def parse_plan2_interest_rates(interest_payload: dict[str, Any]) -> list[dict[str, Any]]:
    """Parse historical and active Plan 2 interest rate intervals (including PMR caps)."""
    url = "https://www.gov.uk/guidance/how-interest-is-calculated-plan-2"
    updated = interest_payload.get("public_updated_at")
    soup = BeautifulSoup(interest_payload["details"]["body"], "html.parser")
    rows: list[dict[str, Any]] = []

    # 1. Historical tables: headers ['Date', 'Interest rate', 'Interest rate type']
    for table in soup.find_all("table"):
        trs = table.find_all("tr")
        if len(trs) < 2:
            continue
        headers = [clean_text(c.get_text()).lower() for c in trs[0].find_all(["th", "td"])]
        if headers[:3] != ["date", "interest rate", "interest rate type"]:
            continue

        for tr in trs[1:]:
            cells = [clean_text(c.get_text()) for c in tr.find_all(["td", "th"])]
            if len(cells) < 3:
                continue
            valid_from, valid_to = parse_date_range(cells[0])
            pcts = [float(p) for p in PCT_RE.findall(cells[1])]
            if not pcts:
                raise ValueError(f"Could not parse interest percentage from: {cells[1]!r}")

            rate_type = cells[2]
            rate_type_lower = rate_type.lower()
            is_capped = "cap" in rate_type_lower
            is_flat_cap = is_capped and "up to" not in rate_type_lower and len(pcts) == 1
            cap_override = CAP_PCT_RE.search(cells[1])

            if len(pcts) == 1:
                min_rate = pcts[0]
                max_rate = pcts[0]
                pmr_cap = pcts[0] if is_capped else None
            elif cap_override:
                min_rate = pcts[0]
                pmr_cap = float(cap_override.group(1))
                max_rate = pmr_cap
            else:
                min_rate = pcts[0]
                max_rate = pcts[1]
                pmr_cap = pcts[1] if is_capped else None

            rows.append(
                {
                    "plan_code": "plan_2",
                    "valid_from": valid_from,
                    "valid_to": valid_to,
                    "min_rate_pct": min_rate,
                    "max_rate_pct": max_rate,
                    "uncapped_max_rate_pct": None if is_flat_cap else round(min_rate + 3.0, 4),
                    "pmr_cap_pct": pmr_cap,
                    "rate_type": rate_type,
                    "is_pmr_capped": is_capped,
                    "source_section": "historical_table",
                    "source_url": url,
                    "source_updated_at": updated,
                }
            )

    if not rows:
        raise ValueError("Zero historical Plan 2 interest rate rows parsed from GOV.UK.")

    # 2. Active interest rate window from Table 0 (Income and interest rate examples)
    example_table = find_active_example_table(soup)
    if example_table is None:
        raise ValueError("Could not locate GOV.UK current income/interest rate example table.")

    parsed_ex: list[tuple[int, str, list[float]]] = []
    for tr in example_table.find_all("tr")[1:]:
        cells = [clean_text(c.get_text()) for c in tr.find_all(["td", "th"])]
        if len(cells) < 2 or not GBP_RE.search(cells[0]):
            continue
        pcts = [float(p) for p in PCT_RE.findall(cells[1])]
        if not pcts:
            continue
        parsed_ex.append((parse_gbp(cells[0]), cells[1], pcts))

    if len(parsed_ex) < 2:
        raise ValueError("Unexpectedly short GOV.UK current interest rate example table.")

    parsed_ex.sort(key=lambda item: item[0])
    low_pcts = parsed_ex[0][2]
    high_cell = parsed_ex[-1][1]
    high_pcts = parsed_ex[-1][2]

    active_min = low_pcts[0]
    active_uncapped_max = high_pcts[0]
    cap_match = CAP_PCT_RE.search(high_cell)
    active_cap = float(cap_match.group(1)) if cap_match else None
    active_max = active_cap if active_cap is not None else active_uncapped_max

    date_match = DATE_RANGE_RE.search(high_cell)
    if date_match:
        active_from = parse_uk_date(date_match.group(1))
        active_to = parse_uk_date(date_match.group(2))
    else:
        max_hist_end = max(r["valid_to"] for r in rows)
        active_from = max_hist_end + timedelta(days=1)
        end_year = active_from.year + 1 if active_from.month >= 9 else active_from.year
        active_to = date(end_year, 8, 31)

    if not any(r["valid_from"] == active_from for r in rows):
        rows.append(
            {
                "plan_code": "plan_2",
                "valid_from": active_from,
                "valid_to": active_to,
                "min_rate_pct": active_min,
                "max_rate_pct": active_max,
                "uncapped_max_rate_pct": active_uncapped_max,
                "pmr_cap_pct": active_cap,
                "rate_type": "RPI up to interest cap" if active_cap is not None else "RPI+3%",
                "is_pmr_capped": active_cap is not None,
                "source_section": "active_example_table",
                "source_url": url,
                "source_updated_at": updated,
            }
        )

    rows.sort(key=lambda r: r["valid_from"])
    return rows
