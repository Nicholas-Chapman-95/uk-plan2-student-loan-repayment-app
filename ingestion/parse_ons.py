"""Parser for ONS MM23 monthly consumer price inflation JSON time series."""

from __future__ import annotations

from datetime import date, datetime
from typing import Any

ONS_SERIES_MAP: dict[str, tuple[str, str]] = {
    "ons_rpi_yoy": ("CZBH", "rpi_yoy_pct"),
    "ons_rpi_index": ("CHAW", "rpi_index"),
    "ons_cpih_yoy": ("L55O", "cpih_yoy_pct"),
    "ons_cpih_index": ("L522", "cpih_index"),
    "ons_awe_yoy": ("KAC3", "awe_yoy_pct"),
}


def parse_ons_series(payloads: dict[str, dict[str, Any]]) -> list[dict[str, Any]]:
    """Normalize ONS MM23 monthly arrays (RPI & CPIH) into typed rows."""
    rows: list[dict[str, Any]] = []

    for source_key, (expected_cdid, metric_key) in ONS_SERIES_MAP.items():
        payload = payloads[source_key]
        desc = payload.get("description", {})
        cdid = str(desc.get("cdid", expected_cdid)).upper()
        title = str(desc.get("title", ""))
        release_date = desc.get("releaseDate")
        months = payload.get("months", [])

        if not months:
            raise ValueError(f"ONS series {source_key} ({cdid}) contains zero monthly records.")

        for item in months:
            raw_val = item.get("value")
            if raw_val in (None, ""):
                continue
            year_int = int(item["year"])
            month_name = str(item["month"]).strip()
            month_int = datetime.strptime(month_name, "%B").month
            period_date = date(year_int, month_int, 1)

            rows.append(
                {
                    "series_id": cdid,
                    "metric_key": metric_key,
                    "series_title": title,
                    "period_date": period_date,
                    "year": year_int,
                    "month": month_int,
                    "value": float(raw_val),
                    "source_dataset": str(item.get("sourceDataset", "MM23")),
                    "update_date": str(item.get("updateDate", release_date or "")),
                }
            )

    rows.sort(key=lambda r: (r["series_id"], r["period_date"]))
    return rows
