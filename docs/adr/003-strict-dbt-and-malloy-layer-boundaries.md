# ADR-003: Strict dbt Layering and a Three-Tier Malloy Semantic Layer Over Public Marts Only

- **Status:** Accepted
- **Date:** 2026-12-24

## Context
Early prototypes of small analytics apps often blur layer boundaries: staging SQL files join multiple sources, export scripts read `stg_*` tables directly, and semantic models bypass marts. That saves ten minutes on day one and creates brittle, hard-to-audit pipelines by week two.

We also needed a clear boundary between what **Malloy** should own and what **DuckDB SQL macros** should own.

## Decision
1. **Strict dbt layering (`dbt/models/`):**
   - **Declared sources** (`_govuk__sources.yml`, `_ons__sources.yml`) using `dbt-duckdb` `meta.external_location` — zero hardcoded `read_parquet(...)` paths in model SQL.
   - **Staging (`views`):** Strictly 1:1 cleaning, casting, and renaming (`stg_govuk__*`, `stg_ons__*`). Zero joins, pivots, or cross-source enrichments.
   - **Intermediate (`views`):** All pivots (`int_ons__macro_monthly_pivoted`), historical upper-threshold joins, March RPI anchoring, and SCD Type 2 boundary stitching (`int_plan2__policy_dates`, `int_plan2__policy_intervals`).
   - **Public Marts (`full-refresh tables`):** Four clean consumption tables (`dim_plan2_policy_intervals`, `dim_plan2_policy_monthly`, `fct_ons_macro_monthly`, `dim_ons_macro_regimes`), each paired with a co-located `.yml` schema documenting explicit `config.materialized`, `refresh_strategy`, and data tests.
2. **Marts-only consumption:** Both `dbt/scripts/export_artifacts.py` and the entire `semantic/` layer read **exclusively** from the four public marts.
3. **Three-tier Malloy layout (`semantic/`):**
   - `001_bases/marts/` — thin 1:1 bindings to public mart Parquets.
   - `002_transforms/` — reusable annual rollups (`ons_macro_annual.malloy`).
   - `003_models/` — curated consumer models with `primary_key`, `#(doc)` annotations, duration-weighted SCD2 metrics, and 7 validated views exported via `index.malloy`.
4. **Clear split between Malloy and DuckDB macros:** Malloy does not support `WITH RECURSIVE` stateful monthly balance loops, so Malloy governs historical policy & ONS macro analytics while `dbt/macros/plan2/simulate_plan2_monthly.sql` governs stateful cashflow projections.

## Consequences
- **Positive:** Every layer has one obvious job, `dbt build` runs 158 checks in ~1.5 seconds, and `semantic/scripts/build_semantic.mjs` validates all 7 Malloy views on every CI run.
- **Trade-off:** More small files than a monolithic script, offset by clear naming conventions and an interactive Floorplan codebase map.
