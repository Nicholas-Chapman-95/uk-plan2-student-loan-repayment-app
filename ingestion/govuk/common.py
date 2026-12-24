"""Shared HTML, currency, percentage, and UK date helpers for GOV.UK Plan 2 parsers."""

from __future__ import annotations

import re
from datetime import date, datetime

from bs4 import BeautifulSoup, Tag

DATE_FMT = "%d %B %Y"
DATE_RANGE_RE = re.compile(
    r"(\d{1,2}\s+[A-Za-z]+\s+\d{4})\s+(?:to|and)\s+(\d{1,2}\s+[A-Za-z]+\s+\d{4})",
    re.IGNORECASE,
)
GBP_RE = re.compile(r"£\s*([0-9][0-9,]*)")
PCT_RE = re.compile(r"(\d+(?:\.\d+)?)\s*%")
CAP_PCT_RE = re.compile(
    r"(?:capped\s+(?:at|to)|limited\s+to|cap\s+of)\s*(\d+(?:\.\d+)?)\s*%",
    re.IGNORECASE,
)


def clean_text(text: str) -> str:
    return re.sub(r"\s+", " ", text).strip()


def parse_uk_date(raw: str) -> date:
    return datetime.strptime(clean_text(raw), DATE_FMT).date()


def parse_gbp(raw: str) -> int:
    match = GBP_RE.search(raw)
    if not match:
        raise ValueError(f"Could not parse GBP currency from: {raw!r}")
    return int(match.group(1).replace(",", ""))


def parse_date_range(raw: str) -> tuple[date, date]:
    match = DATE_RANGE_RE.search(raw)
    if not match:
        raise ValueError(f"Could not parse date range from: {raw!r}")
    return parse_uk_date(match.group(1)), parse_uk_date(match.group(2))


def find_active_example_table(soup: BeautifulSoup) -> Tag | None:
    for table in soup.find_all("table"):
        trs = table.find_all("tr")
        if not trs:
            continue
        headers = [clean_text(c.get_text()).lower() for c in trs[0].find_all(["th", "td"])]
        if headers[:2] == ["your annual income", "your total interest rate"]:
            return table
    return None
