# ADR-002: Weekly GitHub Actions Cron & Cloudflare Static Assets Instead of Airflow and GCS

- **Status:** Accepted
- **Date:** 2026-12-24

## Context
Official UK Plan 2 inputs change on a slow, predictable cadence:
- **ONS CPIH / RPI (`MM23`) and Average Weekly Earnings (`LMS`):** monthly (typically mid-month Tuesday/Wednesday).
- **GOV.UK Plan 2 thresholds:** annually on 6 April (currently frozen at £29,385 until April 2030).
- **GOV.UK Plan 2 interest rates & PMR caps:** annually on 1 September, plus occasional ad-hoc PMR cap notices.

The four published mart Parquet files total **~26 KB**.

We evaluated running Apache Airflow (or Dagster) + Google Cloud Storage (GCS) vs. GitHub Actions cron + Git-versioned static artifacts deployed to Cloudflare Workers Static Assets.

## Decision
We chose **GitHub Actions weekly cron + Cloudflare Workers Static Assets** and explicitly skipped Airflow and GCS:
- `.github/workflows/refresh-data.yml` runs every **Thursday at 09:00 UTC** (24–48 hours after ONS monthly releases) plus manual `workflow_dispatch`.
- `ingestion/run_ingestion.py` hashes every fetched source (SHA-256) and emits `data_changed=true|false` to `$GITHUB_OUTPUT`. When upstream sources haven't changed (~3 out of 4 weeks), the job exits in ~30 seconds with zero file churn.
- When upstream data *does* change, the job runs `ruff`, `pytest`, `dbt build` (158 checks), mart export, Malloy validation (7 views), and Vite build, then opens a Pull Request (`chore/data-refresh`) for human-in-the-loop review.
- If a GOV.UK HTML layout change or ONS error breaks ingestion, the workflow automatically files a GitHub Issue linking to the failed run.
- Static assets are hosted on Cloudflare Workers Static Assets (`nick-chapman.co.uk/projects/student-loan*`) at **£0/month** with zero Worker invocations for static files.

## Consequences
- **Positive:** £0/month operating cost, zero always-on servers or metadata databases to patch, and every data update leaves an exact Git PR diff as an audit trail.
- **Positive:** Human approval before new government numbers deploy to production.
- **Trade-off:** GitHub auto-pauses scheduled workflows after 60 days of repository inactivity (and emails the owner to re-enable).
- **When to revisit:** If datasets grow beyond a few megabytes (e.g. adding postcode-level earnings or microdata), move published Parquets to **Cloudflare R2** (same vendor, £0 egress). Introduce Dagster/Airflow only if the project grows into multi-DAG, hourly, or cross-warehouse orchestration.
