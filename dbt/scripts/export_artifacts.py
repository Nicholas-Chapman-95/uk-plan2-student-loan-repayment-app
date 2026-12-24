"""Export public dbt mart Parquets, compiled Plan 2 SQL macros, and default snapshot (marts-only)."""

from __future__ import annotations

import json
from datetime import date
from pathlib import Path

import duckdb
from jinja2 import Environment, FileSystemLoader

REPO_ROOT = Path(__file__).resolve().parent.parent.parent
WAREHOUSE_PATH = REPO_ROOT / "data" / "warehouse" / "plan2.duckdb"
RAW_MANIFEST_PATH = REPO_ROOT / "data" / "raw" / "manifest.json"
DBT_PLAN2_MACROS_DIR = REPO_ROOT / "dbt" / "macros" / "plan2"
OUT_DIR = REPO_ROOT / "web" / "public" / "data"

# Dependency-ordered list of Plan 2 dbt macro files (1 DuckDB macro per file)
PLAN2_MACRO_ORDER = (
    "plan2_uncapped_interest_rate_pct",
    "plan2_effective_interest_rate_pct",
    "plan2_monthly_paye_repayment",
    "plan2_projected_threshold",
    "simulate_plan2_monthly",
)


def bundle_plan2_macros(macros_dir: Path = DBT_PLAN2_MACROS_DIR) -> str:
    """Compile the single-file dbt macros in dbt/macros/plan2/*.sql into one DuckDB SQL bundle."""
    env = Environment(loader=FileSystemLoader(str(macros_dir)), autoescape=False)
    sections = [
        (
            "-- =============================================================================\n"
            "-- GENERATED FILE — DO NOT EDIT DIRECTLY.\n"
            "-- Compiled from single-file dbt macros in dbt/macros/plan2/*.sql\n"
            "-- Executed identically in dbt-duckdb and browser DuckDB-WASM.\n"
            "-- ============================================================================="
        )
    ]
    for name in PLAN2_MACRO_ORDER:
        tmpl = env.get_template(f"{name}.sql")
        macro_fn = getattr(tmpl.module, f"ddl_{name}")
        ddl = str(macro_fn()).strip()
        sections.append(ddl)
    return "\n\n".join(sections) + "\n"


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    con = duckdb.connect(str(WAREHOUSE_PATH), read_only=True)

    # 1. Export public mart Parquet tables ONLY (zero staging/intermediate reads)
    marts = [
        "dim_plan2_policy_intervals",
        "dim_plan2_policy_monthly",
        "fct_ons_macro_monthly",
        "dim_ons_macro_regimes",
    ]
    for old_pq in OUT_DIR.glob("*.parquet"):
        if old_pq.stem not in marts:
            old_pq.unlink()
    # Remove unused legacy malloy manifest from web/public/data (lives in semantic/dist/)
    legacy_manifest = OUT_DIR / "malloy_manifest.json"
    if legacy_manifest.exists():
        legacy_manifest.unlink()

    row_counts: dict[str, int] = {}
    for tbl in marts:
        count = int(con.execute(f"SELECT COUNT(*) FROM {tbl}").fetchone()[0])
        if count <= 0:
            raise RuntimeError(f"Refusing to export empty dbt mart: {tbl}")
        out_path = OUT_DIR / f"{tbl}.parquet"
        con.execute(
            f"COPY (SELECT * FROM {tbl}) TO '{out_path}' (FORMAT PARQUET, COMPRESSION ZSTD)"
        )
        row_counts[tbl] = count

    # 2. Bundle single-source-of-truth dbt/macros/plan2/*.sql for DuckDB-WASM (1 HTTP fetch)
    bundled_macro_sql = bundle_plan2_macros()
    (OUT_DIR / "plan2_macros.sql").write_text(bundled_macro_sql, encoding="utf-8")

    # 3. Read currently active GOV.UK policy from public mart dim_plan2_policy_intervals
    active = con.execute(
        """
        SELECT
            lower_threshold_gbp,
            upper_threshold_gbp,
            monthly_threshold_gbp,
            min_rate_pct,
            pmr_cap_pct,
            valid_to
        FROM dim_plan2_policy_intervals
        WHERE is_current_interval
        LIMIT 1
        """
    ).fetchone()
    active_lower, active_upper, active_monthly, active_rpi_pct, active_cap_pct, active_cap_end = active

    # 4. Read coupled 20-year ONS macro regimes directly from public mart dim_ons_macro_regimes
    regime_rows = con.execute(
        """
        SELECT
            regime_key,
            regime_label,
            nominal_salary_growth_pct,
            real_wage_growth_pp,
            future_rpi_pct,
            future_cpih_pct,
            window_months,
            CAST(window_start_date AS VARCHAR),
            CAST(window_end_date AS VARCHAR)
        FROM dim_ons_macro_regimes
        ORDER BY sort_order
        """
    ).fetchall()

    brackets: dict[str, dict] = {}
    win_months = 240
    win_start = ""
    win_end = ""
    for rk, label, sal_g, rw, rpi, cpih, w_n, w_s, w_e in regime_rows:
        brackets[rk] = {
            "label": label,
            "salaryGrowth": float(sal_g),
            "futureRpi": float(rpi),
            "futureCpih": float(cpih),
        }
        win_months, win_start, win_end = int(w_n), w_s, w_e

    default_threshold_policy = "frozen_to_2030"
    nom_sal_mid = brackets["base"]["salaryGrowth"]

    # 5. Pre-compute default 3-regime snapshot for instant first paint
    sim_start_date = date.today().replace(day=1)
    sim_start_iso = sim_start_date.isoformat()
    mem = duckdb.connect(":memory:")
    mem.execute(bundled_macro_sql)
    default_inputs = {
        "balance": 45000,
        "graduationYear": 2020,
        "salary": 50000,
        "thresholdPolicy": default_threshold_policy,
    }
    snap_scenarios: dict[str, list[dict]] = {}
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
                float(default_inputs["balance"]),
                float(default_inputs["salary"]),
                int(default_inputs["graduationYear"]),
                sim_start_date,
                br["salaryGrowth"] / 100.0,
                br["futureRpi"] / 100.0,
                br["futureCpih"] / 100.0,
                default_threshold_policy,
                nom_sal_mid / 100.0,
                float(active_lower),
                float(active_upper),
                float(active_rpi_pct),
                float(active_cap_pct) if active_cap_pct is not None else None,
                active_cap_end,
            ],
        ).fetchall()
        cols = [d[0] for d in mem.description]
        snap_scenarios[key] = [dict(zip(cols, r)) for r in rows]

    (OUT_DIR / "default_snapshot.json").write_text(
        json.dumps({"inputs": default_inputs, "scenarios": snap_scenarios}, separators=(",", ":")),
        encoding="utf-8",
    )

    # 6. Export pipeline metadata (public marts & source attribution only)
    raw_manifest = json.loads(RAW_MANIFEST_PATH.read_text(encoding="utf-8"))
    meta = {
        "data_as_of_utc": raw_manifest["generated_at_utc"],
        "active_policy": {
            "lower_threshold_gbp": int(active_lower),
            "upper_threshold_gbp": int(active_upper),
            "monthly_threshold_gbp": int(active_monthly),
            "rpi_pct": float(active_rpi_pct),
            "pmr_cap_pct": float(active_cap_pct) if active_cap_pct is not None else None,
            "cap_end_date": str(active_cap_end),
            "sim_start_date": sim_start_iso,
        },
        "ons_window_20y": {
            "months": win_months,
            "start": win_start,
            "end": win_end,
        },
        "default_threshold_policy": default_threshold_policy,
        "default_brackets": brackets,
        "row_counts": row_counts,
        "sources": raw_manifest["sources"],
    }
    (OUT_DIR / "pipeline_meta.json").write_text(json.dumps(meta, indent=2) + "\n", encoding="utf-8")
    print(
        f"Exported marts-only artifacts + {len(PLAN2_MACRO_ORDER)} bundled dbt macros "
        f"({win_start}..{win_end}, n={win_months}): "
        f"Low={brackets['worst']['salaryGrowth']}%/{brackets['worst']['futureRpi']}%, "
        f"Avg={brackets['base']['salaryGrowth']}%/{brackets['base']['futureRpi']}%, "
        f"High={brackets['best']['salaryGrowth']}%/{brackets['best']['futureRpi']}%"
    )


if __name__ == "__main__":
    main()
