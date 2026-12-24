"""Export public dbt mart Parquets, compiled Plan 2 SQL macros, and default snapshot (marts-only)."""

from __future__ import annotations

import json
import sys
from datetime import date
from pathlib import Path
from typing import Any

import duckdb

SCRIPTS_DIR = Path(__file__).resolve().parent
if str(SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_DIR))

from build_snapshot import DEFAULT_SNAPSHOT_INPUTS, build_default_snapshot
from bundle_macros import PLAN2_MACRO_ORDER, REPO_ROOT, bundle_plan2_macros

WAREHOUSE_PATH = REPO_ROOT / "data" / "warehouse" / "plan2.duckdb"
RAW_MANIFEST_PATH = REPO_ROOT / "data" / "raw" / "manifest.json"
OUT_DIR = REPO_ROOT / "web" / "public" / "data"

PUBLIC_MARTS = (
    "dim_plan2_policy_intervals",
    "dim_plan2_policy_monthly",
    "fct_ons_macro_monthly",
    "dim_ons_macro_regimes",
)


def export_mart_parquets(con: duckdb.DuckDBPyConnection) -> dict[str, int]:
    """Export only the four finished public mart tables as ZSTD Parquet files."""
    for old_pq in OUT_DIR.glob("*.parquet"):
        if old_pq.stem not in PUBLIC_MARTS:
            old_pq.unlink()
    legacy_manifest = OUT_DIR / "malloy_manifest.json"
    if legacy_manifest.exists():
        legacy_manifest.unlink()

    row_counts: dict[str, int] = {}
    for tbl in PUBLIC_MARTS:
        count = int(con.execute(f"SELECT COUNT(*) FROM {tbl}").fetchone()[0])
        if count <= 0:
            raise RuntimeError(f"Refusing to export empty dbt mart: {tbl}")
        out_path = OUT_DIR / f"{tbl}.parquet"
        con.execute(f"COPY (SELECT * FROM {tbl}) TO '{out_path}' (FORMAT PARQUET, COMPRESSION ZSTD)")
        row_counts[tbl] = count
    return row_counts


def load_active_policy(con: duckdb.DuckDBPyConnection) -> dict[str, Any]:
    row = con.execute(
        """
        SELECT lower_threshold_gbp, upper_threshold_gbp, monthly_threshold_gbp,
               min_rate_pct, pmr_cap_pct, valid_to
        FROM dim_plan2_policy_intervals
        WHERE is_current_interval
        LIMIT 1
        """
    ).fetchone()
    lower, upper, monthly, rpi_pct, cap_pct, cap_end = row
    return {
        "lower_threshold_gbp": int(lower),
        "upper_threshold_gbp": int(upper),
        "monthly_threshold_gbp": int(monthly),
        "rpi_pct": float(rpi_pct),
        "pmr_cap_pct": float(cap_pct) if cap_pct is not None else None,
        "cap_end_date": str(cap_end),
        "cap_end_date_obj": cap_end,
    }


def load_macro_regimes(con: duckdb.DuckDBPyConnection) -> tuple[dict[str, dict[str, Any]], dict[str, Any]]:
    rows = con.execute(
        """
        SELECT regime_key, regime_label, nominal_salary_growth_pct,
               future_rpi_pct, future_cpih_pct, window_months,
               CAST(window_start_date AS VARCHAR), CAST(window_end_date AS VARCHAR)
        FROM dim_ons_macro_regimes
        ORDER BY sort_order
        """
    ).fetchall()
    brackets: dict[str, dict[str, Any]] = {}
    window = {"months": 240, "start": "", "end": ""}
    for rk, label, sal_g, rpi, cpih, w_n, w_s, w_e in rows:
        brackets[rk] = {
            "label": label,
            "salaryGrowth": float(sal_g),
            "futureRpi": float(rpi),
            "futureCpih": float(cpih),
        }
        window = {"months": int(w_n), "start": w_s, "end": w_e}
    return brackets, window


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    con = duckdb.connect(str(WAREHOUSE_PATH), read_only=True)

    row_counts = export_mart_parquets(con)
    bundled_macro_sql = bundle_plan2_macros()
    (OUT_DIR / "plan2_macros.sql").write_text(bundled_macro_sql, encoding="utf-8")

    active_policy = load_active_policy(con)
    brackets, ons_window = load_macro_regimes(con)
    sim_start_date = date.today().replace(day=1)

    snapshot = build_default_snapshot(bundled_macro_sql, brackets, active_policy, sim_start_date)
    (OUT_DIR / "default_snapshot.json").write_text(
        json.dumps(snapshot, separators=(",", ":")), encoding="utf-8"
    )

    raw_manifest = json.loads(RAW_MANIFEST_PATH.read_text(encoding="utf-8"))
    meta = {
        "data_as_of_utc": raw_manifest["generated_at_utc"],
        "active_policy": {
            "lower_threshold_gbp": active_policy["lower_threshold_gbp"],
            "upper_threshold_gbp": active_policy["upper_threshold_gbp"],
            "monthly_threshold_gbp": active_policy["monthly_threshold_gbp"],
            "rpi_pct": active_policy["rpi_pct"],
            "pmr_cap_pct": active_policy["pmr_cap_pct"],
            "cap_end_date": active_policy["cap_end_date"],
            "sim_start_date": sim_start_date.isoformat(),
        },
        "ons_window_20y": ons_window,
        "default_threshold_policy": DEFAULT_SNAPSHOT_INPUTS["thresholdPolicy"],
        "default_brackets": brackets,
        "row_counts": row_counts,
        "sources": raw_manifest["sources"],
    }
    (OUT_DIR / "pipeline_meta.json").write_text(json.dumps(meta, indent=2) + "\n", encoding="utf-8")
    print(
        f"Exported marts-only artifacts + {len(PLAN2_MACRO_ORDER)} bundled dbt macros "
        f"({ons_window['start']}..{ons_window['end']}, n={ons_window['months']}): "
        f"Low={brackets['worst']['salaryGrowth']}%/{brackets['worst']['futureRpi']}%, "
        f"Avg={brackets['base']['salaryGrowth']}%/{brackets['base']['futureRpi']}%, "
        f"High={brackets['best']['salaryGrowth']}%/{brackets['best']['futureRpi']}%"
    )


if __name__ == "__main__":
    main()
