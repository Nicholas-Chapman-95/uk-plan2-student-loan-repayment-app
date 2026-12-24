"""Fetch official GOV.UK Content API and ONS MM23 JSON endpoints."""

from __future__ import annotations

import hashlib
import json
import ssl
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import certifi
import httpx

USER_AGENT = "uk-plan2-student-loan-repayment-app/0.1 (+https://nick-chapman.co.uk)"


@dataclass(frozen=True)
class SourceSpec:
    key: str
    url: str
    publisher: str
    description: str


SOURCES: tuple[SourceSpec, ...] = (
    SourceSpec(
        key="govuk_plan2_interest",
        url="https://www.gov.uk/api/content/guidance/how-interest-is-calculated-plan-2",
        publisher="GOV.UK / SLC",
        description="Plan 2 current & historical interest rates (2012–present), PMR caps, and worked examples",
    ),
    SourceSpec(
        key="govuk_previous_thresholds",
        url="https://www.gov.uk/api/content/guidance/previous-annual-repayment-thresholds",
        publisher="GOV.UK / SLC",
        description="Historical annual student loan repayment thresholds (2016–present)",
    ),
    SourceSpec(
        key="govuk_repaying_guide",
        url="https://www.gov.uk/api/content/repaying-your-student-loan",
        publisher="GOV.UK / SLC",
        description="Active Plan 2 thresholds, 9% repayment rate, and 30-year write-off rules",
    ),
    SourceSpec(
        key="ons_rpi_yoy",
        url="https://www.ons.gov.uk/economy/inflationandpriceindices/timeseries/czbh/mm23/data",
        publisher="ONS",
        description="RPI All Items: 12-month percentage change (CZBH)",
    ),
    SourceSpec(
        key="ons_rpi_index",
        url="https://www.ons.gov.uk/economy/inflationandpriceindices/timeseries/chaw/mm23/data",
        publisher="ONS",
        description="RPI All Items Index: Jan 1987=100 (CHAW)",
    ),
    SourceSpec(
        key="ons_cpih_yoy",
        url="https://www.ons.gov.uk/economy/inflationandpriceindices/timeseries/l55o/mm23/data",
        publisher="ONS",
        description="CPIH Annual Rate: All Items 2015=100 (L55O)",
    ),
    SourceSpec(
        key="ons_cpih_index",
        url="https://www.ons.gov.uk/economy/inflationandpriceindices/timeseries/l522/mm23/data",
        publisher="ONS",
        description="CPIH Index: All Items 2015=100 (L522)",
    ),
    SourceSpec(
        key="ons_awe_yoy",
        url="https://www.ons.gov.uk/employmentandlabourmarket/peopleinwork/earningsandworkinghours/timeseries/kac3/lms/data",
        publisher="ONS",
        description="Average Weekly Earnings: Whole Economy YoY 3-Month Avg Growth % (KAC3)",
    ),
)


def _extract_source_updated_at(payload: dict[str, Any]) -> str | None:
    if "public_updated_at" in payload:
        return str(payload["public_updated_at"])
    desc = payload.get("description")
    if isinstance(desc, dict) and desc.get("releaseDate"):
        return str(desc["releaseDate"])
    return None


def fetch_all_sources(raw_dir: Path, offline: bool = False) -> dict[str, dict[str, Any]]:
    """Fetch all official JSON endpoints (or load cached snapshots if offline=True)."""
    raw_dir.mkdir(parents=True, exist_ok=True)
    payloads: dict[str, dict[str, Any]] = {}
    manifest_sources: dict[str, Any] = {}

    if offline:
        for spec in SOURCES:
            path = raw_dir / f"{spec.key}.json"
            if not path.exists():
                raise FileNotFoundError(f"Offline snapshot missing: {path}")
            raw_bytes = path.read_bytes()
            payload = json.loads(raw_bytes.decode("utf-8"))
            payloads[spec.key] = payload
            manifest_sources[spec.key] = {
                "url": spec.url,
                "publisher": spec.publisher,
                "description": spec.description,
                "sha256": hashlib.sha256(raw_bytes).hexdigest(),
                "source_updated_at": _extract_source_updated_at(payload),
                "snapshot_path": str(path.name),
            }
        return {"payloads": payloads, "manifest_sources": manifest_sources}

    ssl_context = ssl.create_default_context(cafile=certifi.where())
    with httpx.Client(
        timeout=20.0,
        follow_redirects=True,
        verify=ssl_context,
        headers={"User-Agent": USER_AGENT, "Accept": "application/json"},
    ) as client:
        for spec in SOURCES:
            resp = client.get(spec.url)
            resp.raise_for_status()
            payload = resp.json()
            serialized = json.dumps(payload, indent=2, sort_keys=True).encode("utf-8")
            path = raw_dir / f"{spec.key}.json"
            path.write_bytes(serialized)
            payloads[spec.key] = payload
            manifest_sources[spec.key] = {
                "url": spec.url,
                "publisher": spec.publisher,
                "description": spec.description,
                "fetched_at_utc": datetime.now(UTC).isoformat(),
                "sha256": hashlib.sha256(serialized).hexdigest(),
                "source_updated_at": _extract_source_updated_at(payload),
                "snapshot_path": str(path.name),
            }

    return {"payloads": payloads, "manifest_sources": manifest_sources}
