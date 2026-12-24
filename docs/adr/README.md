# Architecture Decision Records (ADRs)

Short, plain-English records of the main architectural and modelling decisions behind the **UK Plan 2 Student Loan Repayment Estimator**, including what we rejected and when we would revisit each call.

| ADR | Decision | Status | Core Trade-Off |
| --- | --- | --- | --- |
| [ADR-001](001-duckdb-wasm-and-single-source-dbt-macros.md) | Single-file DuckDB SQL macros in `dbt/macros/plan2/` compiled for DuckDB-WASM | Accepted | Zero SQL/JS math drift and live client-side simulations vs. a lightweight Jinja bundle step at build time |
| [ADR-002](002-github-actions-cron-over-airflow-and-gcs.md) | Weekly GitHub Actions cron + Cloudflare Static Assets over Airflow & GCS | Accepted | £0/mo zero-infra ops and Git PR audit trail vs. manual/PR-gated refreshes (ideal for 26 KB updated ~14×/yr) |
| [ADR-003](003-strict-dbt-and-malloy-layer-boundaries.md) | Strict dbt layering + 3-tier Malloy semantic layer over public marts only | Accepted | More small files upfront vs. zero staging leakage, 158 automated checks, and clear ownership between SQL macros and Malloy |
| [ADR-004](004-coupled-ons-regimes-and-rpi-vs-cpih.md) | Coupled 20-year ONS macro regimes & separating RPI from CPIH | Accepted | Slightly richer scenario assumptions vs. exposing the real UK Plan 2 payment trap honestly |
