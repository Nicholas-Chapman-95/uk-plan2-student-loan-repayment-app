# UK Plan 2 Student Loan Repayment Estimator

An interactive, \$0/mo public data app built across the four layers of the modern analytics stack (**Ingestion → dbt/DuckDB → Malloy → Browser Data App**) to help UK Plan 2 borrowers see whether they face a **graduate tax**, a **payment trap**, or an **early payoff**, and whether voluntary overpayments are worth the risk.

- **Live Calculator:** [nick-chapman.co.uk/projects/student-loan/](https://nick-chapman.co.uk/projects/student-loan/)
- **Interactive Codebase Map (Floorplan):** [nick-chapman.co.uk/projects/student-loan/architecture.html](https://nick-chapman.co.uk/projects/student-loan/architecture.html)
- **Plain-English Architecture & Diagrams:** [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- **Product Thesis:** [docs/PRODUCT_THESIS.md](docs/PRODUCT_THESIS.md)
- **UK Plan 2 Rules & Findings:** [docs/KEY_FINDINGS_AND_RULES.md](docs/KEY_FINDINGS_AND_RULES.md)
- **Official Data Sources:** [GOV.UK Plan 2 Guidance](https://www.gov.uk/guidance/how-interest-is-calculated-plan-2) & [ONS Inflation / Earnings JSON](https://www.ons.gov.uk/economy/inflationandpriceindices/timeseries/czbh/mm23/data)

---

## How It Fits Together

```mermaid
flowchart LR
  A["Layer 1: Ingestion\nPython + Weekly GitHub Cron\n(GOV.UK + ONS RPI/CPIH/AWE)"] --> B["Layer 2: dbt Core + DuckDB\nsources → staging → intermediate → 4 marts"]
  B -->|4 Public Mart Parquets| C["Layer 3: Malloy Semantic Layer\n001_bases → 002_transforms → 003_models → index.malloy"]
  B -->|4 Public Mart Parquets + SQL Macro| D["Layer 4: Web App\nHTML/CSS/JS + ECharts + DuckDB-WASM"]
```

- **Layer 1 — Ingestion (`ingestion/` + `.github/workflows/refresh-data.yml`):** Downloads live GOV.UK Plan 2 rules and ONS RPI (`CZBH`), CPIH (`L55O`), and AWE (`KAC3`) series with retries, atomic writes, explicit Arrow schemas, and rollover-safe tests. A weekly Thursday GitHub Action checks for changes, skips downstream work when nothing changed, and opens a GitHub Issue if an upstream source breaks.
- **Layer 2 — dbt Core + DuckDB (`dbt/`):** Declared `dbt-duckdb` sources, strict 1:1 staging views, intermediate joins and SCD Type 2 boundary stitching, 4 full-refresh public mart tables (`dim_plan2_policy_intervals`, `dim_plan2_policy_monthly`, `fct_ons_macro_monthly`, `dim_ons_macro_regimes`), and 5 single-file Plan 2 DuckDB macros in `dbt/macros/plan2/`, backed by 158 automated checks.
- **Layer 3 — Malloy Semantic Layer (`semantic/`):** Layered `001_bases → 002_transforms → 003_models → index.malloy` over the public marts only, with duration-weighted historical metrics and 7 validated analysis views.
- **Layer 4 — Browser Data App (`web/`):** Runs the exact same DuckDB SQL macros compiled from `dbt/macros/plan2/` in the browser via DuckDB-WASM as our dbt tests run on the warehouse. Compares 3 coupled 20-year ONS regimes (**Low Pay · High Inflation**, **Average**, **Strong Pay · Low Inflation**), detects the payment trap, solves minimum break-even monthly overpayments, and contrasts PAYE-only vs. overpayment trajectories.

---

## Running Locally

```bash
# 1. Layer 1 — Ingest live GOV.UK & ONS endpoints + lint & unit tests
uv sync
uv run ruff check ingestion/
uv run python -m ingestion.run_ingestion
uv run pytest -v

# 2. Layer 2 — Build dbt models (158 checks), export 4 public mart Parquets & bundled dbt macros
mkdir -p data/warehouse
(cd dbt && uv run dbt build --profiles-dir .)
uv run python dbt/scripts/export_artifacts.py

# 3. Layer 3 — Validate Malloy semantic layer (7 views)
(cd semantic && npm install && npm run build)

# 4. Layer 4 — Run locally
(cd web && npm install && npm run dev)
```

> Educational model using official UK public data — not financial advice.
