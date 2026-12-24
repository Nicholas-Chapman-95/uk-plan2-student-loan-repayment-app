"""Parser for official GOV.UK historical and active Plan 2 repayment thresholds."""

from __future__ import annotations

import re
from datetime import date, timedelta
from typing import Any

from bs4 import BeautifulSoup

from ingestion.govuk.common import (
    GBP_RE,
    clean_text,
    find_active_example_table,
    parse_date_range,
    parse_gbp,
)


def parse_plan2_thresholds(
    previous_payload: dict[str, Any],
    repaying_payload: dict[str, Any],
    interest_payload: dict[str, Any],
) -> list[dict[str, Any]]:
    """Parse historical and active Plan 2 repayment thresholds (lower + cross-verified active upper)."""
    rows: list[dict[str, Any]] = []

    # 1. Historical Plan 2 lower thresholds from /guidance/previous-annual-repayment-thresholds
    prev_url = "https://www.gov.uk/guidance/previous-annual-repayment-thresholds"
    prev_updated = previous_payload.get("public_updated_at")
    soup_prev = BeautifulSoup(previous_payload["details"]["body"], "html.parser")

    plan2_heading = soup_prev.find(
        lambda tag: tag.name in ("h2", "h3") and clean_text(tag.get_text()) == "Plan 2"
    )
    if plan2_heading is None:
        raise ValueError("Could not locate 'Plan 2' section on GOV.UK previous thresholds page.")

    plan2_table = plan2_heading.find_next("table")
    if plan2_table is None:
        raise ValueError("Could not locate Plan 2 table after 'Plan 2' heading.")

    for tr in plan2_table.find_all("tr")[1:]:
        cells = [clean_text(c.get_text()) for c in tr.find_all(["td", "th"])]
        if len(cells) < 2:
            continue
        valid_from, valid_to = parse_date_range(cells[0])
        lower_gbp = parse_gbp(cells[1])
        rows.append(
            {
                "plan_code": "plan_2",
                "valid_from": valid_from,
                "valid_to": valid_to,
                "lower_threshold_gbp": lower_gbp,
                "upper_threshold_gbp": None,
                "monthly_threshold_gbp": lower_gbp // 12,
                "weekly_threshold_gbp": lower_gbp // 52,
                "source_section": "historical_table",
                "source_url": prev_url,
                "source_updated_at": prev_updated,
            }
        )

    if not rows:
        raise ValueError("Zero historical Plan 2 threshold rows parsed from GOV.UK.")

    # 2. Active Plan 2 lower threshold from /repaying-your-student-loan (what-you-pay)
    repay_url = "https://www.gov.uk/repaying-your-student-loan/what-you-pay"
    repay_updated = repaying_payload.get("public_updated_at")
    what_you_pay = next(
        (p for p in repaying_payload["details"]["parts"] if p["slug"] == "what-you-pay"),
        None,
    )
    if what_you_pay is None:
        raise ValueError("Missing 'what-you-pay' part in GOV.UK repaying-your-student-loan.")

    soup_repay = BeautifulSoup(what_you_pay["body"], "html.parser")
    active_lower = None
    active_monthly = None
    active_weekly = None
    for table in soup_repay.find_all("table"):
        trs = table.find_all("tr")
        if len(trs) < 2:
            continue
        headers = [clean_text(c.get_text()).lower() for c in trs[0].find_all(["th", "td"])]
        if len(headers) >= 4 and "year" not in headers[1]:
            continue
        for tr in trs[1:]:
            cells = [clean_text(c.get_text()) for c in tr.find_all(["td", "th"])]
            if cells and cells[0] == "Plan 2" and len(cells) >= 4:
                active_lower = parse_gbp(cells[1])
                active_monthly = parse_gbp(cells[2])
                active_weekly = parse_gbp(cells[3])
                break
        if active_lower is not None:
            break

    if active_lower is None:
        raise ValueError("Could not locate active Plan 2 row in GOV.UK what-you-pay table.")

    # 3. Active Plan 2 upper threshold & cross-page lower threshold check from interest guidance
    soup_int = BeautifulSoup(interest_payload["details"]["body"], "html.parser")
    ex_table = find_active_example_table(soup_int)
    if ex_table is not None:
        ex_rows = [
            [clean_text(c.get_text()) for c in tr.find_all(["td", "th"])]
            for tr in ex_table.find_all("tr")[1:]
        ]
        parsed_incomes = [parse_gbp(r[0]) for r in ex_rows if len(r) >= 2 and GBP_RE.search(r[0])]
        if parsed_incomes and min(parsed_incomes) != active_lower:
            raise ValueError(
                f"Cross-page GOV.UK threshold mismatch: what-you-pay has £{active_lower}, "
                f"interest guidance example table starts at £{min(parsed_incomes)}."
            )

    interest_text = clean_text(soup_int.get_text(" "))
    upper_match = re.search(
        r"higher repayment threshold is\s*£\s*([0-9][0-9,]*)",
        interest_text,
        re.IGNORECASE,
    )
    if not upper_match:
        raise ValueError("Could not parse active Plan 2 higher repayment threshold from GOV.UK.")
    active_upper = int(upper_match.group(1).replace(",", ""))
    if active_upper <= active_lower:
        raise ValueError(f"Invalid Plan 2 threshold band: upper £{active_upper} <= lower £{active_lower}.")

    rows.sort(key=lambda r: r["valid_from"])
    latest_hist = rows[-1]
    if latest_hist["lower_threshold_gbp"] == active_lower and latest_hist["valid_to"] >= date.today():
        latest_hist["upper_threshold_gbp"] = active_upper
        latest_hist["monthly_threshold_gbp"] = active_monthly
        latest_hist["weekly_threshold_gbp"] = active_weekly
    else:
        active_from = latest_hist["valid_to"] + timedelta(days=1)
        active_to = date(active_from.year + 1, 4, 5)
        rows.append(
            {
                "plan_code": "plan_2",
                "valid_from": active_from,
                "valid_to": active_to,
                "lower_threshold_gbp": active_lower,
                "upper_threshold_gbp": active_upper,
                "monthly_threshold_gbp": active_monthly,
                "weekly_threshold_gbp": active_weekly,
                "source_section": "active_guidance",
                "source_url": repay_url,
                "source_updated_at": repay_updated,
            }
        )

    rows.sort(key=lambda r: r["valid_from"])
    return rows
