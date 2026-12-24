"""Precomputes the default 3-regime Plan 2 snapshot JSON for instant first-paint rendering."""

from __future__ import annotations

from datetime import date
from typing import Any

import duckdb

DEFAULT_SNAPSHOT_INPUTS: dict[str, Any] = {
    "balance": 45000,
    "graduationYear": 2020,
    "salary": 50000,
    "thresholdPolicy": "frozen_to_2030",
}


def build_default_snapshot(
    bundled_macro_sql: str,
    brackets: dict[str, dict[str, Any]],
    active_policy: dict[str, Any],
    sim_start_date: date,
) -> dict[str, Any]:
    """Run the compiled DuckDB Plan 2 simulator across the 3 default ONS regimes."""
    mem = duckdb.connect(":memory:")
    mem.execute(bundled_macro_sql)

    nom_sal_mid = brackets["base"]["salaryGrowth"]
    default_policy = DEFAULT_SNAPSHOT_INPUTS["thresholdPolicy"]
    snap_scenarios: dict[str, list[dict[str, Any]]] = {}

    for key, br in brackets.items():
        rows = mem.execute(
            """
            SELECT
                step_month, CAST(month_date AS VARCHAR) AS month_date, tax_year,
                annual_salary, lower_threshold, upper_threshold, annual_interest_rate_pct,
                paye_repayment, voluntary_overpayment,
                closing_balance, closing_balance_real,
                cum_repaid_nominal, cum_repaid_real,
                cum_interest_nominal, cum_interest_real,
                cum_voluntary_nominal, cum_voluntary_real,
                written_off_amount, written_off_amount_real,
                base_closing_balance, base_closing_balance_real,
                base_cum_repaid_nominal, base_cum_repaid_real,
                base_cum_interest_nominal, base_cum_interest_real,
                base_written_off_amount, base_written_off_amount_real,
                is_write_off_month
            FROM simulate_plan2_monthly(?, ?, ?, ?, ?, ?, ?, ?, ?, 0.0, 0.0, ?, ?, ?, ?, ?)
            ORDER BY step_month
            """,
            [
                float(DEFAULT_SNAPSHOT_INPUTS["balance"]),
                float(DEFAULT_SNAPSHOT_INPUTS["salary"]),
                int(DEFAULT_SNAPSHOT_INPUTS["graduationYear"]),
                sim_start_date,
                br["salaryGrowth"] / 100.0,
                br["futureRpi"] / 100.0,
                br["futureCpih"] / 100.0,
                default_policy,
                nom_sal_mid / 100.0,
                float(active_policy["lower_threshold_gbp"]),
                float(active_policy["upper_threshold_gbp"]),
                float(active_policy["rpi_pct"]),
                float(active_policy["pmr_cap_pct"]) if active_policy["pmr_cap_pct"] is not None else None,
                active_policy["cap_end_date_obj"],
            ],
        ).fetchall()
        cols = [d[0] for d in mem.description]
        snap_scenarios[key] = [dict(zip(cols, r)) for r in rows]

    return {"inputs": dict(DEFAULT_SNAPSHOT_INPUTS), "scenarios": snap_scenarios}
