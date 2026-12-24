"""Export clean dbt DuckDB Parquet tables, shared SQL macro, and pipeline metadata to web/public/data/."""

from __future__ import annotations

import json
import os
import shutil
from pathlib import Path

import duckdb

REPO_ROOT = Path(__file__).resolve().parent.parent.parent
DBT_DIR = REPO_ROOT / "dbt"
WAREHOUSE_PATH = REPO_ROOT / "data" / "warehouse" / "plan2.duckdb"
RAW_MANIFEST_PATH = REPO_ROOT / "data" / "raw" / "manifest.json"
MACRO_SQL_PATH = REPO_ROOT / "sql" / "plan2_macros.sql"
OUT_DIR = REPO_ROOT / "web" / "public" / "data"


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    os.chdir(DBT_DIR)
    con = duckdb.connect(str(WAREHOUSE_PATH), read_only=True)

    # 1. Export only real-data Parquet tables for Malloy & DuckDB-WASM
    tables = [
        "int_plan2_policy_intervals",
        "dim_plan2_policy_monthly",
        "stg_ons_macro_monthly",
        "stg_govuk_plan2_worked_examples",
    ]
    row_counts: dict[str, int] = {}
    for tbl in tables:
        out_path = OUT_DIR / f"{tbl}.parquet"
        con.execute(
            f"COPY (SELECT * FROM {tbl}) TO '{out_path}' (FORMAT PARQUET, COMPRESSION ZSTD)"
        )
        row_counts[tbl] = int(con.execute(f"SELECT COUNT(*) FROM {tbl}").fetchone()[0])

    # 2. Copy single-source-of-truth DuckDB SQL macro file for DuckDB-WASM
    shutil.copy2(MACRO_SQL_PATH, OUT_DIR / "plan2_macros.sql")

    # 3. Extract active GOV.UK policy constants & smoke-test simulate_plan2_monthly()
    active = con.execute(
        """
        SELECT lower_threshold_gbp, upper_threshold_gbp, min_rate_pct, pmr_cap_pct, valid_to
        FROM int_plan2_policy_intervals
        ORDER BY valid_from DESC
        LIMIT 1
        """
    ).fetchone()
    active_lower, active_upper, active_rpi_pct, active_cap_pct, active_cap_end = active

    # Compute trailing 10-year ONS macro benchmarks to verify macro works cleanly
    benchmarks = con.execute(
        """
        SELECT
            ROUND(MEDIAN(rpi_yoy_pct), 2) AS median_rpi_10y,
            ROUND(MEDIAN(cpih_yoy_pct), 2) AS median_cpih_10y,
            ROUND(MEDIAN(awe_yoy_pct), 2) AS median_awe_10y
        FROM stg_ons_macro_monthly
        WHERE period_date >= (SELECT MAX(period_date) - INTERVAL 10 YEAR FROM stg_ons_macro_monthly)
        """
    ).fetchone()
    med_rpi, med_cpih, med_awe = [float(x) for x in benchmarks]

    mem = duckdb.connect(":memory:")
    mem.execute(MACRO_SQL_PATH.read_text(encoding="utf-8"))
    default_inputs = {
        "balance": 45000,
        "graduationYear": 2020,
        "salary": 45000,
        "salaryGrowth": med_awe,
        "futureRpi": med_rpi,
        "futureCpih": med_cpih,
        "thresholdPolicy": "frozen_to_2030",
        "thresholdGrowth": med_awe,
    }
    rows = mem.execute(
        """
        SELECT
            step_month, CAST(month_date AS VARCHAR) AS month_date, tax_year,
            annual_salary, lower_threshold, upper_threshold, annual_interest_rate_pct,
            opening_balance, interest_added, paye_repayment,
            closing_balance, closing_balance_real,
            cum_repaid_nominal, cum_repaid_real,
            cum_interest_nominal, cum_interest_real,
            written_off_amount, written_off_amount_real, is_write_off_month
        FROM simulate_plan2_monthly(?, ?, ?, DATE '2027-01-01', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ORDER BY step_month
        """,
        [
            float(default_inputs["balance"]),
            float(default_inputs["salary"]),
            int(default_inputs["graduationYear"]),
            default_inputs["salaryGrowth"] / 100.0,
            default_inputs["futureRpi"] / 100.0,
            default_inputs["futureCpih"] / 100.0,
            default_inputs["thresholdPolicy"],
            default_inputs["thresholdGrowth"] / 100.0,
            float(active_lower),
            float(active_upper),
            float(active_rpi_pct),
            float(active_cap_pct) if active_cap_pct is not None else None,
            active_cap_end,
        ],
    ).fetchall()
    assert len(rows) > 10, "Default Plan 2 simulation returned unexpectedly few rows."
    cols = [d[0] for d in mem.description]
    (OUT_DIR / "default_snapshot.json").write_text(
        json.dumps({"inputs": default_inputs, "rows": [dict(zip(cols, r)) for r in rows]}, separators=(",", ":")),
        encoding="utf-8",
    )

    # 4. Export GOV.UK worked examples + pipeline metadata
    worked_rows = con.execute(
        """
        SELECT
            e.income_label,
            e.annual_income_gbp,
            e.uncapped_interest_rate_pct AS govuk_uncapped_pct,
            e.applied_interest_rate_pct AS govuk_applied_pct,
            ROUND(plan2_effective_interest_rate_pct(
                e.annual_income_gbp, p.lower_threshold_gbp, p.upper_threshold_gbp, p.min_rate_pct, p.pmr_cap_pct
            ), 2) AS model_applied_pct,
            e.is_capped
        FROM stg_govuk_plan2_worked_examples e
        INNER JOIN int_plan2_policy_intervals p
            ON e.as_of_date BETWEEN p.valid_from AND p.valid_to
        ORDER BY e.annual_income_gbp
        """
    ).fetchall()
    worked_cols = [d[0] for d in con.description]

    raw_manifest = json.loads(RAW_MANIFEST_PATH.read_text(encoding="utf-8"))
    meta = {
        "data_as_of_utc": raw_manifest["generated_at_utc"],
        "active_policy": {
            "lower_threshold_gbp": int(active_lower),
            "upper_threshold_gbp": int(active_upper),
            "monthly_threshold_gbp": int(active_lower) // 12,
            "rpi_pct": float(active_rpi_pct),
            "pmr_cap_pct": float(active_cap_pct) if active_cap_pct is not None else None,
            "cap_end_date": str(active_cap_end),
            "sim_start_date": "2027-01-01",
        },
        "ons_benchmarks_10y": {
            "median_rpi_pct": med_rpi,
            "median_cpih_pct": med_cpih,
            "median_awe_growth_pct": med_awe,
        },
        "row_counts": row_counts,
        "worked_examples": [dict(zip(worked_cols, r)) for r in worked_rows],
        "sources": raw_manifest["sources"],
    }
    (OUT_DIR / "pipeline_meta.json").write_text(json.dumps(meta, indent=2) + "\n", encoding="utf-8")
    print(f"Exported {len(tables)} real-data Parquet tables + SQL macro + default snapshot to {OUT_DIR}")
    print(f"10y ONS benchmarks: RPI={med_rpi}%, CPIH={med_cpih}%, AWE wage growth={med_awe}%")


if __name__ == "__main__":
    main()
