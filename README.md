# UK Plan 2 Student Loan Repayment Estimator

A minimal, end-to-end \$0/mo public data product built across all four layers of the modern analytics stack (**Ingestion → dbt/DuckDB → Malloy → Interactive Data App**) for UK Plan 2 Student Loans.

- **Live App:** [`https://nick-chapman.co.uk/projects/student-loan/`](https://nick-chapman.co.uk/projects/student-loan/)
- **Official Data Sources:** [GOV.UK Content API](https://www.gov.uk/guidance/how-interest-is-calculated-plan-2) & [ONS Inflation / Earnings JSON](https://www.ons.gov.uk/economy/inflationandpriceindices/timeseries/czbh/mm23/data)

---

## Architecture (100% Real Official UK Data)

```mermaid
flowchart LR
  A["Layer 1: Ingestion\nPython + GitHub Actions\n(GOV.UK + ONS RPI/CPIH/AWE)"] --> B["Layer 2: Modelling\ndbt Core + DuckDB\n(SCD Type 2 Policy + Tests)"]
  B --> C["Layer 3: Semantic Layer\nMalloy\n(Live Macro & Policy Views)"]
  B -->|ZSTD Parquet + SQL Macro| D["Layer 4: Web App\nHTML/CSS/JS + Basecoat UI\n+ ECharts + DuckDB-WASM"]
  C -->|Live ONS Benchmarks| D
```

- **Zero synthetic grids in dbt:** Layer 2 models only real official GOV.UK thresholds, interest rates, PMR caps, and ONS monthly RPI (`CZBH`), CPIH (`L55O`), and UK Average Weekly Earnings (`KAC3`), verified by `47` automated dbt tests (including live GOV.UK worked-example reconciliation).
- **Malloy owns dynamic analytics & benchmarks:** [`semantic/plan2_policy.malloy`](semantic/plan2_policy.malloy) computes governed 10-year UK macro benchmarks and Plan 2 policy metrics directly over the exported Parquet tables.
- **Single-engine SQL parity:** [`sql/plan2_macros.sql`](sql/plan2_macros.sql) runs identically in `dbt-duckdb` and `DuckDB-WASM` in the browser to project your monthly balance until payoff or the 30-year write-off.

---

## Running Locally

```bash
# 1. Layer 1 — Ingest live GOV.UK & ONS endpoints + parser tests
uv sync
uv run python -m ingestion.run_ingestion
uv run pytest -v

# 2. Layer 2 — Build dbt models, run 47 tests, export Parquet & SQL macro
mkdir -p data/warehouse
(cd dbt && uv run dbt build --profiles-dir .)
uv run python dbt/scripts/export_artifacts.py

# 3. Layer 3 — Validate Malloy semantic models & export compiled SQL manifest
(cd semantic && npm install && npm run build)

# 4. Layer 4 — Run locally or deploy to Cloudflare Workers Static Assets
(cd web && npm install && npm run dev)
(cd web && npm run deploy)
```

> Educational model using official UK public data — not financial advice.
