"""Defensive parsers for official GOV.UK Plan 2 student loan Content API payloads."""

from __future__ import annotations

import re
from datetime import date, datetime, timedelta
from typing import Any

from bs4 import BeautifulSoup

DATE_FMT = "%d %B %Y"
DATE_RANGE_RE = re.compile(
    r"(\d{1,2}\s+[A-Za-z]+\s+\d{4})\s+(?:to|and)\s+(\d{1,2}\s+[A-Za-z]+\s+\d{4})",
    re.IGNORECASE,
)
GBP_RE = re.compile(r"£\s*([0-9][0-9,]*)")
PCT_RE = re.compile(r"(\d+(?:\.\d+)?)\s*%")


def _clean_text(text: str) -> str:
    return re.sub(r"\s+", " ", text).strip()


def _parse_uk_date(raw: str) -> date:
    cleaned = _clean_text(raw)
    return datetime.strptime(cleaned, DATE_FMT).date()


def _parse_gbp(raw: str) -> int:
    match = GBP_RE.search(raw)
    if not match:
        raise ValueError(f"Could not parse GBP currency from: {raw!r}")
    return int(match.group(1).replace(",", ""))


def _parse_date_range(raw: str) -> tuple[date, date]:
    match = DATE_RANGE_RE.search(raw)
    if not match:
        raise ValueError(f"Could not parse date range from: {raw!r}")
    return _parse_uk_date(match.group(1)), _parse_uk_date(match.group(2))


def parse_plan2_thresholds(
    previous_payload: dict[str, Any],
    repaying_payload: dict[str, Any],
    interest_payload: dict[str, Any],
) -> list[dict[str, Any]]:
    """Parse historical and active Plan 2 repayment thresholds (lower + active upper)."""
    rows: list[dict[str, Any]] = []

    # 1. Historical Plan 2 lower thresholds from /guidance/previous-annual-repayment-thresholds
    prev_url = "https://www.gov.uk/guidance/previous-annual-repayment-thresholds"
    prev_updated = previous_payload.get("public_updated_at")
    soup_prev = BeautifulSoup(previous_payload["details"]["body"], "html.parser")

    plan2_heading = soup_prev.find(
        lambda tag: tag.name in ("h2", "h3") and _clean_text(tag.get_text()) == "Plan 2"
    )
    if plan2_heading is None:
        raise ValueError("Could not locate 'Plan 2' section on GOV.UK previous thresholds page.")

    plan2_table = plan2_heading.find_next("table")
    if plan2_table is None:
        raise ValueError("Could not locate Plan 2 table after 'Plan 2' heading.")

    for tr in plan2_table.find_all("tr")[1:]:
        cells = [_clean_text(c.get_text()) for c in tr.find_all(["td", "th"])]
        if len(cells) < 2:
            continue
        valid_from, valid_to = _parse_date_range(cells[0])
        lower_gbp = _parse_gbp(cells[1])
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
        for tr in table.find_all("tr")[1:]:
            cells = [_clean_text(c.get_text()) for c in tr.find_all(["td", "th"])]
            if cells and cells[0] == "Plan 2" and len(cells) >= 4:
                active_lower = _parse_gbp(cells[1])
                active_monthly = _parse_gbp(cells[2])
                active_weekly = _parse_gbp(cells[3])
                break
        if active_lower is not None:
            break

    if active_lower is None:
        raise ValueError("Could not locate active Plan 2 row in GOV.UK what-you-pay table.")

    # 3. Active Plan 2 upper threshold from /guidance/how-interest-is-calculated-plan-2
    soup_int = BeautifulSoup(interest_payload["details"]["body"], "html.parser")
    interest_text = _clean_text(soup_int.get_text(" "))
    upper_match = re.search(
        r"higher repayment threshold is\s*£\s*([0-9][0-9,]*)",
        interest_text,
        re.IGNORECASE,
    )
    if not upper_match:
        raise ValueError("Could not parse active Plan 2 higher repayment threshold from GOV.UK.")
    active_upper = int(upper_match.group(1).replace(",", ""))

    max_hist_end = max(r["valid_to"] for r in rows)
    active_from = max_hist_end + timedelta(days=1)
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
        headers = [_clean_text(c.get_text()).lower() for c in trs[0].find_all(["th", "td"])]
        if headers[:3] != ["date", "interest rate", "interest rate type"]:
            continue

        for tr in trs[1:]:
            cells = [_clean_text(c.get_text()) for c in tr.find_all(["td", "th"])]
            if len(cells) < 3:
                continue
            valid_from, valid_to = _parse_date_range(cells[0])
            pcts = [float(p) for p in PCT_RE.findall(cells[1])]
            if not pcts:
                raise ValueError(f"Could not parse interest percentage from: {cells[1]!r}")

            rate_type = cells[2]
            rate_type_lower = rate_type.lower()
            is_capped = "cap" in rate_type_lower

            if len(pcts) == 1:
                min_rate = pcts[0]
                max_rate = pcts[0]
                pmr_cap = pcts[0] if is_capped else None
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
                    "uncapped_max_rate_pct": round(min_rate + 3.0, 4)
                    if rate_type_lower != "interest cap"
                    else None,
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
    example_table = None
    for table in soup.find_all("table"):
        trs = table.find_all("tr")
        if not trs:
            continue
        headers = [_clean_text(c.get_text()).lower() for c in trs[0].find_all(["th", "td"])]
        if headers[:2] == ["your annual income", "your total interest rate"]:
            example_table = table
            break

    if example_table is None:
        raise ValueError("Could not locate GOV.UK current income/interest rate example table.")

    ex_rows = [
        [_clean_text(c.get_text()) for c in tr.find_all(["td", "th"])]
        for tr in example_table.find_all("tr")[1:]
    ]
    if len(ex_rows) < 2:
        raise ValueError("Unexpectedly short GOV.UK current interest rate example table.")

    low_pcts = [float(p) for p in PCT_RE.findall(ex_rows[0][1])]
    high_cell = ex_rows[-1][1]
    high_pcts = [float(p) for p in PCT_RE.findall(high_cell)]
    if not low_pcts or not high_pcts:
        raise ValueError(f"Could not parse active interest rates from {ex_rows[0]} / {ex_rows[-1]}")

    active_min = low_pcts[0]
    active_uncapped_max = high_pcts[0]
    cap_match = re.search(r"capped at\s*(\d+(?:\.\d+)?)\s*%", high_cell, re.IGNORECASE)
    active_cap = float(cap_match.group(1)) if cap_match else None
    active_max = active_cap if active_cap is not None else active_uncapped_max

    date_match = DATE_RANGE_RE.search(high_cell)
    if date_match:
        active_from = _parse_uk_date(date_match.group(1))
        active_to = _parse_uk_date(date_match.group(2))
    else:
        max_hist_end = max(r["valid_to"] for r in rows)
        active_from = max_hist_end + timedelta(days=1)
        active_to = date(active_from.year + 1, 8, 31)

    # Avoid duplicating if GOV.UK already moved the active period into the historical tables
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


def parse_plan2_worked_examples(interest_payload: dict[str, Any]) -> list[dict[str, Any]]:
    """Parse GOV.UK's published Plan 2 income-to-interest worked examples for dbt reconciliation."""
    url = "https://www.gov.uk/guidance/how-interest-is-calculated-plan-2"
    soup = BeautifulSoup(interest_payload["details"]["body"], "html.parser")
    examples: list[dict[str, Any]] = []

    for table in soup.find_all("table"):
        trs = table.find_all("tr")
        if not trs:
            continue
        headers = [_clean_text(c.get_text()).lower() for c in trs[0].find_all(["th", "td"])]
        if headers[:2] != ["your annual income", "your total interest rate"]:
            continue

        for tr in trs[1:]:
            cells = [_clean_text(c.get_text()) for c in tr.find_all(["td", "th"])]
            if len(cells) < 2:
                continue
            income_gbp = _parse_gbp(cells[0])
            pcts = [float(p) for p in PCT_RE.findall(cells[1])]
            uncapped_pct = pcts[0]
            cap_match = re.search(r"capped at\s*(\d+(?:\.\d+)?)\s*%", cells[1], re.IGNORECASE)
            applied_pct = float(cap_match.group(1)) if cap_match else uncapped_pct
            date_match = DATE_RANGE_RE.search(cells[1])
            as_of_date = _parse_uk_date(date_match.group(1)) if date_match else None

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
        break

    if not examples:
        raise ValueError("Zero GOV.UK Plan 2 worked examples parsed.")

    # Fill as_of_date from any capped row in the same table
    default_as_of = next((e["as_of_date"] for e in examples if e["as_of_date"] is not None), None)
    for ex in examples:
        if ex["as_of_date"] is None:
            ex["as_of_date"] = default_as_of

    return examples
