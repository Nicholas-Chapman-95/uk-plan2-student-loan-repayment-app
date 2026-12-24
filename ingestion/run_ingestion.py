"""CLI runner for Layer 1 ingestion: GOV.UK + ONS → validated raw snapshots + explicit-schema Parquet."""

from __future__ import annotations

import argparse
import json
import os
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import pyarrow as pa
import pyarrow.parquet as pq

from ingestion.fetch_sources import fetch_all_sources, write_bytes_atomic
from ingestion.parse_govuk import (
    parse_plan2_interest_rates,
    parse_plan2_thresholds,
    parse_plan2_worked_examples,
)
from ingestion.parse_ons import parse_ons_series

REPO_ROOT = Path(__file__).resolve().parent.parent
RAW_DIR = REPO_ROOT / "data" / "raw"
NORMALIZED_DIR = REPO_ROOT / "data" / "normalized"

SCHEMAS: dict[str, pa.Schema] = {
    "raw_govuk_plan2_thresholds.parquet": pa.schema(
        [
            ("plan_code", pa.string()),
            ("valid_from", pa.date32()),
            ("valid_to", pa.date32()),
            ("lower_threshold_gbp", pa.int64()),
            ("upper_threshold_gbp", pa.int64()),
            ("monthly_threshold_gbp", pa.int64()),
            ("weekly_threshold_gbp", pa.int64()),
            ("source_section", pa.string()),
            ("source_url", pa.string()),
            ("source_updated_at", pa.string()),
        ]
    ),
    "raw_govuk_plan2_interest_rates.parquet": pa.schema(
        [
            ("plan_code", pa.string()),
            ("valid_from", pa.date32()),
            ("valid_to", pa.date32()),
            ("min_rate_pct", pa.float64()),
            ("max_rate_pct", pa.float64()),
            ("uncapped_max_rate_pct", pa.float64()),
            ("pmr_cap_pct", pa.float64()),
            ("rate_type", pa.string()),
            ("is_pmr_capped", pa.bool_()),
            ("source_section", pa.string()),
            ("source_url", pa.string()),
            ("source_updated_at", pa.string()),
        ]
    ),
    "raw_govuk_plan2_worked_examples.parquet": pa.schema(
        [
            ("plan_code", pa.string()),
            ("income_label", pa.string()),
            ("annual_income_gbp", pa.int64()),
            ("uncapped_interest_rate_pct", pa.float64()),
            ("applied_interest_rate_pct", pa.float64()),
            ("is_capped", pa.bool_()),
            ("as_of_date", pa.date32()),
            ("source_url", pa.string()),
        ]
    ),
    "raw_ons_macro_monthly.parquet": pa.schema(
        [
            ("series_id", pa.string()),
            ("metric_key", pa.string()),
            ("series_title", pa.string()),
            ("period_date", pa.date32()),
            ("year", pa.int64()),
            ("month", pa.int64()),
            ("value", pa.float64()),
            ("source_dataset", pa.string()),
            ("update_date", pa.string()),
        ]
    ),
}


def _write_parquet_atomic(rows: list[dict[str, Any]], filename: str) -> int:
    out_path = NORMALIZED_DIR / filename
    out_path.parent.mkdir(parents=True, exist_ok=True)
    table = pa.Table.from_pylist(rows, schema=SCHEMAS[filename])
    tmp_path = out_path.with_suffix(".parquet.tmp")
    pq.write_table(table, tmp_path)
    os.replace(tmp_path, out_path)
    return len(rows)


def run(offline: bool = False) -> dict[str, Any]:
    fetched = fetch_all_sources(RAW_DIR, offline=offline)
    payloads = fetched["payloads"]

    # Parse & validate ALL datasets in memory BEFORE writing any raw or normalized files
    thresholds = parse_plan2_thresholds(
        payloads["govuk_previous_thresholds"],
        payloads["govuk_repaying_guide"],
        payloads["govuk_plan2_interest"],
    )
    interest_rates = parse_plan2_interest_rates(payloads["govuk_plan2_interest"])
    worked_examples = parse_plan2_worked_examples(
        payloads["govuk_plan2_interest"],
        fallback_as_of_date=interest_rates[-1]["valid_from"],
    )
    ons_macro = parse_ons_series(payloads)

    # Atomically commit raw snapshots (live mode only) after all parsers succeed
    for key, serialized in fetched["serialized"].items():
        write_bytes_atomic(RAW_DIR / f"{key}.json", serialized)

    outputs = {
        "raw_govuk_plan2_thresholds.parquet": _write_parquet_atomic(
            thresholds, "raw_govuk_plan2_thresholds.parquet"
        ),
        "raw_govuk_plan2_interest_rates.parquet": _write_parquet_atomic(
            interest_rates, "raw_govuk_plan2_interest_rates.parquet"
        ),
        "raw_govuk_plan2_worked_examples.parquet": _write_parquet_atomic(
            worked_examples, "raw_govuk_plan2_worked_examples.parquet"
        ),
        "raw_ons_macro_monthly.parquet": _write_parquet_atomic(
            ons_macro, "raw_ons_macro_monthly.parquet"
        ),
    }

    manifest_path = RAW_DIR / "manifest.json"
    prev_manifest = (
        json.loads(manifest_path.read_text(encoding="utf-8")) if manifest_path.exists() else {}
    )
    prev_shas = {k: v.get("sha256") for k, v in prev_manifest.get("sources", {}).items()}
    new_shas = {k: v.get("sha256") for k, v in fetched["manifest_sources"].items()}
    data_changed = prev_shas != new_shas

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
        "data_changed": data_changed,
        "sources": fetched["manifest_sources"],
        "normalized_outputs": outputs,
    }
    write_bytes_atomic(manifest_path, (json.dumps(manifest, indent=2) + "\n").encode("utf-8"))
    return manifest


def main() -> None:
    parser = argparse.ArgumentParser(description="Ingest GOV.UK Plan 2 & ONS macro datasets.")
    parser.add_argument(
        "--offline",
        action="store_true",
        help="Re-parse cached snapshots in data/raw/ without making network requests.",
    )
    parser.add_argument(
        "--github-output",
        type=Path,
        default=None,
        help="Optional GITHUB_OUTPUT file path to write data_changed=true|false.",
    )
    args = parser.parse_args()
    manifest = run(offline=args.offline)
    if args.github_output is not None:
        with args.github_output.open("a", encoding="utf-8") as fh:
            fh.write(f"data_changed={'true' if manifest['data_changed'] else 'false'}\n")
    print(json.dumps({"data_changed": manifest["data_changed"], **manifest["normalized_outputs"]}, indent=2))


if __name__ == "__main__":
    main()
