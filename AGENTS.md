# Agent Instructions — UK Plan 2 Student Loan Repayment App

End-to-end public-safe data product proving the 4-layer analytics stack (`Ingestion → dbt/DuckDB → Malloy → Interactive Data App`) for UK Plan 2 Student Loans at \$0/mo.

## Architecture & Commands

1. **Layer 1 — Ingestion (`ingestion/`)**
   - `uv run python -m ingestion.run_ingestion` — fetches official GOV.UK Content API JSON & ONS MM23 JSON, writes snapshots to `data/raw/` and typed Parquet to `data/normalized/`.
   - `uv run pytest` — runs parser & historical regression tests.

2. **Layer 2 — Warehouse Modelling (`dbt/`)**
   - `cd dbt && uv run dbt build --profiles-dir .` — builds staging, SCD Type 2 policy intervals, monthly policy dimension, cohort simulations mart (via shared DuckDB SQL macro), and runs GOV.UK worked-example reconciliation tests.
   - `uv run python dbt/scripts/export_artifacts.py` — exports compact Parquet marts, the shared simulation SQL macro, default snapshot, and metadata to `web/public/data/`.

3. **Layer 3 — Semantic Layer (`semantic/`)**
   - `cd semantic && npm run build` — validates `.malloy` models against the DuckDB marts and exports the Malloy source + compiled DuckDB SQL manifest to `web/public/data/malloy_manifest.json`.

4. **Layer 4 — Web App (`web/`)**
   - Pure HTML + CSS (`basecoat-css` + Tailwind v4 mapped to `nick-chapman.co.uk` `DESIGN.md` tokens) + vanilla JavaScript + `DuckDB-WASM`.
   - `cd web && npm run dev` — local dev server.
   - `cd web && npm run build` — builds static assets into `web/dist/projects/student-loan/`.
   - `cd web && cf deploy` — deploys via `cloudflare.config.ts` to `https://nick-chapman.co.uk/projects/student-loan/*` (never add a Wrangler config file).

## Rules

- **100% public-safe:** Official GOV.UK / SLC / ONS data only; zero proprietary employer references or personal credentials.
- **No fabricated numbers:** Every historical rate, threshold, and worked example must trace to a verified official source.
- **Single-engine math parity:** Plan 2 monthly simulation logic lives in the shared DuckDB SQL macro (`dbt/macros/plan2_simulation.sql` exported for DuckDB-WASM). Never duplicate diverging JS calculation formulas.
