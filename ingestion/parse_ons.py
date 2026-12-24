"""Parser for ONS MM23 (RPI & CPIH) and LMS (Average Weekly Earnings) monthly JSON time series."""

from __future__ import annotations

from datetime import date, datetime
from typing import Any

# source_key -> (expected_cdid, metric_key, default_dataset, min_expected_rows)
ONS_SERIES_MAP: dict[str, tuple[str, str, str, int]] = {
    "ons_rpi_yoy": ("CZBH", "rpi_yoy_pct", "MM23", 400),
    "ons_rpi_index": ("CHAW", "rpi_index", "MM23", 400),
    "ons_cpih_yoy": ("L55O", "cpih_yoy_pct", "MM23", 400),
    "ons_cpih_index": ("L522", "cpih_index", "MM23", 400),
    "ons_awe_yoy": ("KAC3", "awe_yoy_pct", "LMS", 240),
}

ONS_MISSING_MARKERS = {"", ":", "-", "..", "c", "n/a", "null"}


def parse_ons_series(payloads: dict[str, dict[str, Any]]) -> list[dict[str, Any]]:
    """Normalize ONS MM23 & LMS monthly arrays into strictly typed, deduplicated rows."""
    rows: list[dict[str, Any]] = []
    seen_keys: set[tuple[str, date]] = set()

    for source_key, (expected_cdid, metric_key, default_dataset, min_rows) in ONS_SERIES_MAP.items():
        payload = payloads[source_key]
        desc = payload.get("description", {})
        cdid = str(desc.get("cdid", "")).strip().upper()
        if cdid != expected_cdid:
            raise ValueError(
                f"ONS CDID mismatch for {source_key}: expected {expected_cdid!r}, got {cdid!r}"
            )

        title = str(desc.get("title", ""))
        release_date = desc.get("releaseDate")
        months = payload.get("months", [])
        if not months:
            raise ValueError(f"ONS series {source_key} ({cdid}) contains zero monthly records.")

        series_count = 0
        for item in months:
            raw_val = item.get("value")
            if raw_val is None or str(raw_val).strip().lower() in ONS_MISSING_MARKERS:
                continue
            year_int = int(item["year"])
            month_name = str(item["month"]).strip()
            month_int = datetime.strptime(month_name, "%B").month
            period_date = date(year_int, month_int, 1)

            key = (cdid, period_date)
            if key in seen_keys:
                raise ValueError(f"Duplicate ONS observation detected for {cdid} on {period_date}")
            seen_keys.add(key)

            rows.append(
                {
                    "series_id": cdid,
                    "metric_key": metric_key,
                    "series_title": title,
                    "period_date": period_date,
                    "year": year_int,
                    "month": month_int,
                    "value": float(raw_val),
                    "source_dataset": str(item.get("sourceDataset") or default_dataset),
                    "update_date": str(item.get("updateDate") or release_date or ""),
                }
            )
            series_count += 1

        if series_count < min_rows:
            raise ValueError(
                f"ONS series {cdid} returned only {series_count} valid rows (expected >= {min_rows})."
            )

    rows.sort(key=lambda r: (r["series_id"], r["period_date"]))
    return rows
