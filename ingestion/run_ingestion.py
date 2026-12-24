"""CLI runner for Layer 1 ingestion: GOV.UK + ONS → raw snapshots + normalized Parquet."""

from __future__ import annotations

import argparse
import json
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import pyarrow as pa
import pyarrow.parquet as pq

from ingestion.fetch_sources import fetch_all_sources
from ingestion.parse_govuk import (
    parse_plan2_interest_rates,
    parse_plan2_thresholds,
    parse_plan2_worked_examples,
)
from ingestion.parse_ons import parse_ons_series

REPO_ROOT = Path(__file__).resolve().parent.parent
RAW_DIR = REPO_ROOT / "data" / "raw"
NORMALIZED_DIR = REPO_ROOT / "data" / "normalized"


def _write_parquet(rows: list[dict[str, Any]], out_path: Path) -> int:
    out_path.parent.mkdir(parents=True, exist_ok=True)
    table = pa.Table.from_pylist(rows)
    pq.write_table(table, out_path)
    return len(rows)


def run(offline: bool = False) -> dict[str, Any]:
    fetched = fetch_all_sources(RAW_DIR, offline=offline)
    payloads = fetched["payloads"]

    thresholds = parse_plan2_thresholds(
        payloads["govuk_previous_thresholds"],
        payloads["govuk_repaying_guide"],
        payloads["govuk_plan2_interest"],
    )
    interest_rates = parse_plan2_interest_rates(payloads["govuk_plan2_interest"])
    worked_examples = parse_plan2_worked_examples(payloads["govuk_plan2_interest"])
    ons_macro = parse_ons_series(payloads)

    outputs = {
        "raw_govuk_plan2_thresholds.parquet": _write_parquet(
            thresholds, NORMALIZED_DIR / "raw_govuk_plan2_thresholds.parquet"
        ),
        "raw_govuk_plan2_interest_rates.parquet": _write_parquet(
            interest_rates, NORMALIZED_DIR / "raw_govuk_plan2_interest_rates.parquet"
        ),
        "raw_govuk_plan2_worked_examples.parquet": _write_parquet(
            worked_examples, NORMALIZED_DIR / "raw_govuk_plan2_worked_examples.parquet"
        ),
        "raw_ons_macro_monthly.parquet": _write_parquet(
            ons_macro, NORMALIZED_DIR / "raw_ons_macro_monthly.parquet"
        ),
    }

    manifest_path = RAW_DIR / "manifest.json"
    prev_manifest = (
        json.loads(manifest_path.read_text(encoding="utf-8")) if manifest_path.exists() else {}
    )
    prev_shas = {k: v.get("sha256") for k, v in prev_manifest.get("sources", {}).items()}
    new_shas = {k: v.get("sha256") for k, v in fetched["manifest_sources"].items()}
    data_changed = prev_shas != new_shas

    # Preserve fetched_at_utc / generated_at_utc when upstream SHAs are unchanged so cron runs don't open empty PRs
    if not data_changed and prev_manifest:
        for k, src in fetched["manifest_sources"].items():
            if k in prev_manifest.get("sources", {}) and "fetched_at_utc" in prev_manifest["sources"][k]:
                src["fetched_at_utc"] = prev_manifest["sources"][k]["fetched_at_utc"]
        generated_at = prev_manifest.get("generated_at_utc", datetime.now(UTC).isoformat())
    else:
        generated_at = datetime.now(UTC).isoformat()

    manifest = {
        "generated_at_utc": generated_at,
        "mode": "offline" if offline else "live",
        "sources": fetched["manifest_sources"],
        "normalized_outputs": outputs,
    }
    manifest_path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    return manifest


def main() -> None:
    parser = argparse.ArgumentParser(description="Ingest GOV.UK Plan 2 & ONS macro datasets.")
    parser.add_argument(
        "--offline",
        action="store_true",
        help="Re-parse cached snapshots in data/raw/ without making network requests.",
    )
    args = parser.parse_args()
    manifest = run(offline=args.offline)
    print(json.dumps(manifest["normalized_outputs"], indent=2))


if __name__ == "__main__":
    main()
