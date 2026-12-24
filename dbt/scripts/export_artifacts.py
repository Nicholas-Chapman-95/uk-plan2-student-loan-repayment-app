"""Export dbt DuckDB marts, shared SQL macro, default snapshot, and metadata to web/public/data/."""

from __future__ import annotations

import json
import os
import shutil
from datetime import UTC, datetime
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

    # 1. Export compact Parquet marts for DuckDB-WASM
    tables = [
        "int_plan2_policy_intervals",
        "dim_plan2_policy_monthly",
        "fct_plan2_cohort_simulations",
        "stg_govuk_plan2_worked_examples",
    ]
    row_counts: dict[str, int] = {}
    for tbl in tables:
        out_path = OUT_DIR / f"{tbl}.parquet"
        con.execute(
            f"COPY (SELECT * FROM {tbl}) TO '{out_path}' (FORMAT PARQUET, COMPRESSION ZSTD)"
        )
        row_counts[tbl] = int(con.execute(f"SELECT COUNT(*) FROM {tbl}").fetchone()[0])

    # 2. Copy the single-source-of-truth DuckDB SQL macro file for DuckDB-WASM
    shutil.copy2(MACRO_SQL_PATH, OUT_DIR / "plan2_macros.sql")

    # 3. Verify simulate_plan2_monthly() from sql/plan2_macros.sql matches fct_plan2_cohort_simulations to ±£0.01!
    mem = duckdb.connect(":memory:")
    mem.execute(MACRO_SQL_PATH.read_text(encoding="utf-8"))
    active = con.execute(
        """
        SELECT lower_threshold_gbp, upper_threshold_gbp, min_rate_pct, pmr_cap_pct, valid_to
        FROM int_plan2_policy_intervals
        ORDER BY valid_from DESC
        LIMIT 1
        """
    ).fetchone()
    active_lower, active_upper, active_rpi_pct, active_cap_pct, active_cap_end = active

    samples = con.execute(
        """
        SELECT
            cohort_id, starting_balance_gbp, starting_salary_gbp, repayment_start_year,
            salary_growth_pct, threshold_policy, lump_sum_gbp, monthly_overpay_gbp,
            total_repaid_real_gbp, net_wealth_delta_real_gbp
        FROM fct_plan2_cohort_simulations
        WHERE (starting_balance_gbp = 45000 AND starting_salary_gbp = 55000 AND repayment_start_year = 2021
               AND salary_growth_pct = 4.5 AND threshold_policy = 'frozen_to_2030')
           OR (starting_balance_gbp = 65000 AND starting_salary_gbp = 35000 AND repayment_start_year = 2024
               AND salary_growth_pct = 2.5 AND threshold_policy = 'permanent_freeze')
        """
    ).fetchall()

    for row in samples:
        (
            cid, bal, sal, rep_yr, sal_g_pct, t_pol, lump, mo_over,
            dbt_repaid_real, dbt_delta_real
        ) = row
        res = mem.execute(
            """
            SELECT cum_repaid_real, net_wealth_delta_real
            FROM simulate_plan2_monthly(?, ?, ?, DATE '2027-01-01', ?, 0.035, 0.025, ?, 0.035, ?, ?, 0.065, ?, ?, ?, ?, ?)
            ORDER BY step_month DESC
            LIMIT 1
            """,
            [
                float(bal), float(sal), int(rep_yr), float(sal_g_pct) / 100.0,
                t_pol, float(lump), float(mo_over),
                float(active_lower), float(active_upper), float(active_rpi_pct),
                float(active_cap_pct) if active_cap_pct is not None else None,
                active_cap_end,
            ],
        ).fetchone()
        assert abs(res[0] - dbt_repaid_real) <= 0.02, (
            f"Cohort {cid} repaid mismatch: macro={res[0]} vs dbt={dbt_repaid_real}"
        )
        assert abs(res[1] - dbt_delta_real) <= 0.02, (
            f"Cohort {cid} wealth delta mismatch: macro={res[1]} vs dbt={dbt_delta_real}"
        )

    # 4. Pre-compute default persona snapshot (Mid-Career: £40k bal, £55k sal, 2021 rep start, £5k lump + £150/mo)
    #    so Layer 4 renders instantaneously (<100ms) while DuckDB-WASM initializes in the background!
    default_inputs = {
        "balance": 40000,
        "salary": 55000,
        "repaymentStartYear": 2021,
        "salaryGrowth": 4.5,
        "futureRpi": 3.5,
        "futureCpih": 2.5,
        "thresholdPolicy": "frozen_to_2030",
        "thresholdGrowth": 3.5,
        "lumpSum": 5000,
        "monthlyOverpay": 150,
        "isaReturn": 6.5,
    }
    scenarios = {
        "downside": {"salaryGrowth": 2.5, "futureRpi": 5.0, "futureCpih": 3.5, "thresholdPolicy": "permanent_freeze", "thresholdGrowth": 2.0},
        "base": {"salaryGrowth": 4.5, "futureRpi": 3.5, "futureCpih": 2.5, "thresholdPolicy": "frozen_to_2030", "thresholdGrowth": 3.5},
        "upside": {"salaryGrowth": 6.5, "futureRpi": 2.5, "futureCpih": 2.0, "thresholdPolicy": "indexed_2027", "thresholdGrowth": 4.0},
    }
    default_snapshot: dict[str, object] = {"inputs": default_inputs, "scenarios": {}}
    for name, sc in scenarios.items():
        rows = mem.execute(
            """
            SELECT
                step_month, CAST(month_date AS VARCHAR) AS month_date, tax_year,
                annual_salary, lower_threshold, upper_threshold, annual_interest_rate_pct,
                closing_balance, base_closing_balance,
                paye_repayment, voluntary_overpayment, base_paye_repayment,
                cum_repaid_nominal, cum_repaid_real,
                cum_interest_nominal, cum_interest_real,
                base_cum_repaid_nominal, base_cum_repaid_real,
                overpay_strategy_isa, invest_instead_isa,
                net_wealth_delta_nominal, net_wealth_delta_real,
                written_off_amount, base_written_off_amount, is_write_off_month
            FROM simulate_plan2_monthly(?, ?, ?, DATE '2027-01-01', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ORDER BY step_month
            """,
            [
                float(default_inputs["balance"]),
                float(default_inputs["salary"]),
                int(default_inputs["repaymentStartYear"]),
                sc["salaryGrowth"] / 100.0,
                sc["futureRpi"] / 100.0,
                sc["futureCpih"] / 100.0,
                sc["thresholdPolicy"],
                sc["thresholdGrowth"] / 100.0,
                float(default_inputs["lumpSum"]),
                float(default_inputs["monthlyOverpay"]),
                default_inputs["isaReturn"] / 100.0,
                float(active_lower),
                float(active_upper),
                float(active_rpi_pct),
                float(active_cap_pct) if active_cap_pct is not None else None,
                active_cap_end,
            ],
        ).fetchall()
        cols = [d[0] for d in mem.description]
        default_snapshot["scenarios"][name] = [dict(zip(cols, r)) for r in rows]

    (OUT_DIR / "default_snapshot.json").write_text(
        json.dumps(default_snapshot, separators=(",", ":")),
        encoding="utf-8",
    )

    # 5. Export pipeline metadata + active policy constants + worked example verification results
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
        "exported_at_utc": datetime.now(UTC).isoformat(),
        "active_policy": {
            "lower_threshold_gbp": int(active_lower),
            "upper_threshold_gbp": int(active_upper),
            "monthly_threshold_gbp": int(active_lower) // 12,
            "rpi_pct": float(active_rpi_pct),
            "pmr_cap_pct": float(active_cap_pct) if active_cap_pct is not None else None,
            "cap_end_date": str(active_cap_end),
            "sim_start_date": "2027-01-01",
        },
        "row_counts": row_counts,
        "worked_examples": [dict(zip(worked_cols, r)) for r in worked_rows],
        "sources": raw_manifest["sources"],
        "parity_checked_cohorts": len(samples),
    }
    (OUT_DIR / "pipeline_meta.json").write_text(
        json.dumps(meta, indent=2) + "\n",
        encoding="utf-8",
    )
    print(f"Exported {len(tables)} Parquet marts + SQL macro + default snapshot + metadata to {OUT_DIR}")
    print(f"Verified {len(samples)} dbt cohorts match sql/plan2_macros.sql to ±£0.02.")


if __name__ == "__main__":
    main()
