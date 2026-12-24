# UK Plan 2 Student Loan Repayment Lab

An end-to-end, \$0/mo public data product proving all four layers of the modern analytics stack (**Ingestion → dbt/DuckDB → Malloy → Interactive Data App**) for UK Plan 2 Student Loans.

- **Live App:** [`https://nick-chapman.co.uk/projects/student-loan/`](https://nick-chapman.co.uk/projects/student-loan/)
- **Data Sources:** Official [GOV.UK Content API](https://www.gov.uk/guidance/how-interest-is-calculated-plan-2) & [ONS MM23 Consumer Price Inflation JSON](https://www.ons.gov.uk/economy/inflationandpriceindices/timeseries/czbh/mm23/data)

---

## Architecture

```mermaid
flowchart LR
  A["Layer 1: Ingestion\nPython + GitHub Actions\n(GOV.UK Content API + ONS MM23)"] --> B["Layer 2: Modelling\ndbt Core + DuckDB\n(SCD Type 2 + Shared SQL Macro)"]
  B --> C["Layer 3: Semantic Layer\nMalloy\n(Governed Borrower & Policy Views)"]
  B -->|ZSTD Parquet + SQL Macro| D["Layer 4: Data App\nHTML/CSS/JS + Basecoat UI\n+ DuckDB-WASM on Cloudflare"]
  C -->|Malloy ↔ SQL Manifest| D
```

### Key Engineering Highlights
- **Single-Engine SQL Parity (Zero Duplicate Math):** The Plan 2 monthly compounding, sliding-scale interest, PMR cap, whole-pound HMRC PAYE rounding, and Overpay-vs-ISA counterfactual engine lives in [`sql/plan2_macros.sql`](sql/plan2_macros.sql) and runs identically in `dbt-duckdb` (CI) and `DuckDB-WASM` (browser).
- **SCD Type 2 Policy History (`2012–2027`):** `int_plan2_policy_intervals` unifies 6 April repayment thresholds, 1 September RPI resets, and ad-hoc Prevailing Market Rate (PMR) caps into contiguous non-overlapping date intervals with gap/overlap tests.
- **Automated GOV.UK Reconciliation:** Singular dbt tests verify the sliding-scale + PMR cap formula against live-scraped GOV.UK worked examples (`£29,385`, `£35,000`, `£40,000`, `£45,000`, `£52,885`) and HMRC PAYE rounding rules.
- **Real-Terms Realism:** Separates **ONS RPI (`CZBH`)** (sets Plan 2 interest per law) from **ONS CPIH (`L55O`)** (deflates future pounds into today's purchasing power).
- **Governed Malloy Semantic Layer:** Models `7,776` simulated borrower trajectories (`fct_plan2_cohort_simulations`) to map the **Plan 2 Middle-Earner Trap**, fiscal drag from the £29,385 threshold freeze, and Overpay-vs-ISA break-even bands.

---

## Running Locally

```bash
# 1. Layer 1 — Ingest live GOV.UK & ONS sources + run regression tests
uv sync
uv run python -m ingestion.run_ingestion
uv run pytest -v

# 2. Layer 2 — Build dbt warehouse, run 52 tests, and export Parquet artifacts
mkdir -p data/warehouse
(cd dbt && uv run dbt build --profiles-dir .)
uv run python dbt/scripts/export_artifacts.py

# 3. Layer 3 — Validate Malloy semantic models & export compiled SQL manifest
(cd semantic && npm install && npm run build)

# 4. Layer 4 — Run the interactive Basecoat UI + DuckDB-WASM web app locally
(cd web && npm install && npm run dev)
```

## Deployment (Cloudflare Workers Static Assets)

```bash
cd web
npm run deploy:dry   # dry-run build + asset verification
npm run deploy       # builds dist/projects/student-loan/ and runs cf deploy
```

> Educational model built strictly from official UK public data — not financial advice.
