"""Compiles single-file dbt macros in dbt/macros/plan2/*.sql into one DuckDB SQL bundle."""

from __future__ import annotations

from pathlib import Path

from jinja2 import Environment, FileSystemLoader

REPO_ROOT = Path(__file__).resolve().parent.parent.parent
DBT_PLAN2_MACROS_DIR = REPO_ROOT / "dbt" / "macros" / "plan2"

# Dependency-ordered list of Plan 2 dbt macro files (1 DuckDB macro per file)
PLAN2_MACRO_ORDER = (
    "plan2_uncapped_interest_rate_pct",
    "plan2_effective_interest_rate_pct",
    "plan2_monthly_paye_repayment",
    "plan2_projected_threshold",
    "simulate_plan2_monthly",
)


def bundle_plan2_macros(macros_dir: Path = DBT_PLAN2_MACROS_DIR) -> str:
    """Render each single-file dbt macro via Jinja2 into a single browser-ready SQL file."""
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
        sections.append(str(macro_fn()).strip())
    return "\n\n".join(sections) + "\n"
