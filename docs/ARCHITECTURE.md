# Architecture & How It Works (Plain English)

This document explains how every part of the **UK Plan 2 Student Loan Repayment Estimator** fits together — from live official UK government data all the way to the interactive charts in your browser — with zero paid servers (**£0/month**).

---

## Big Picture: Four Clean Layers

```mermaid
flowchart LR
  subgraph L1["1. Official Data Ingestion (Python)"]
    GOV["GOV.UK Content API\n(Plan 2 thresholds, rates,\nPMR caps & worked examples)"]
    ONS["ONS JSON Time Series\n(RPI CZBH/CHAW, CPIH L55O/L522,\nUK Wage Growth KAC3)"]
    ING["ingestion/\nFetch with retries, validate,\nwrite explicit-schema Parquet"]
    GOV --> ING
    ONS --> ING
  end

  subgraph L2["2. Warehouse & Tests (dbt Core + DuckDB)"]
    STG["Staging Views (1:1)\nstg_govuk__* & stg_ons__*"]
    INT["Intermediate Views\nPivots, joins & SCD2 dates"]
    MARTS["Public Mart Tables (Full Refresh)\ndim_plan2_policy_intervals\ndim_plan2_policy_monthly\nfct_ons_macro_monthly\ndim_ons_macro_regimes"]
    STG --> INT --> MARTS
  end

  subgraph L3["3. Semantic Layer (Malloy)"]
    M1["001_bases/marts/\n(Marts only)"]
    M2["002_transforms/\n(Annual rollups)"]
    M3["003_models/ + index.malloy\n(Governed views & metrics)"]
    M1 --> M2 --> M3
  end

  subgraph L4["4. Interactive Web App (Browser)"]
    STATIC["Static Mart Parquets (~26 KB)\n+ Shared SQL Macro\n+ Precomputed Snapshot"]
    WASM["DuckDB-WASM (in browser)\nRuns compiled dbt Plan 2 macros live"]
    UI["HTML / Tailwind / Basecoat\n+ Apache ECharts"]
    STATIC --> WASM --> UI
  end

  ING --> STG
  MARTS --> M1
  MARTS --> STATIC
```

---

## Layer-by-Layer Plain-English Walkthrough

### 1. Fetching Official UK Data (`ingestion/`)
Every number in this project comes directly from official public UK endpoints — never hardcoded guesses or synthetic cohorts:
- **GOV.UK Content API (3 endpoints):** Historical annual thresholds (2016–present), active Plan 2 thresholds (`£29,385` lower / `£52,885` upper), historical & active interest rates + Prevailing Market Rate (PMR) caps (2012–present), and GOV.UK's published worked examples.
- **Office for National Statistics JSON (5 series):** Monthly RPI (`CZBH`, `CHAW`), CPIH (`L55O`, `L522`), and UK Average Weekly Earnings (`KAC3`).
- **Safety rails:** HTTP retries with exponential backoff, CDID identity verification, cross-page threshold checks, explicit PyArrow schemas, atomic file replacement (`.tmp` → `os.replace`), and 12 automated `pytest` tests (including rollover-safe invariants and synthetic uncapped-year / mid-year cap-lift tests).

### 2. Modelling, Shared Macros & Verification (`dbt/`)
We follow strict analytics-engineering layer boundaries inside DuckDB:
- **Declared `sources`:** `_govuk__sources.yml` and `_ons__sources.yml` bind to normalized Parquet files via `meta.external_location` (zero hardcoded `read_parquet(...)` paths in SQL).
- **Staging (`views`):** Strictly 1:1 cleaning, casting, and renaming — zero joins and zero pivots.
- **Intermediate (`views`):** All pivots (`int_ons__macro_monthly_pivoted`), historical upper-threshold joins (`int_plan2__thresholds_enriched`), March RPI anchoring (`int_plan2__interest_rates_enriched`), and SCD Type 2 boundary stitching (`int_plan2__policy_dates`, `int_plan2__policy_intervals`).
- **Public Marts (`full-refresh tables`):** Four clean consumption tables — every downstream consumer (Malloy, Parquet exporter, web app) reads **marts only**:
  - `dim_plan2_policy_intervals`: Exact effective-dated Plan 2 intervals (`is_current_interval`, `cap_regime`).
  - `dim_plan2_policy_monthly`: Monthly Plan 2 policy history paired with contemporaneous ONS macro rates and CPIH-deflated real thresholds.
  - `fct_ons_macro_monthly`: Monthly UK macro history (`1989–present`) with exact trailing 240-month (20y) and 120-month (10y) flags.
  - `dim_ons_macro_regimes`: The 3 economically coupled 20-year ONS scenarios (**Low Pay · High Inflation**, **Average**, **Strong Pay · Low Inflation**).
- **Single-source Plan 2 macros (`dbt/macros/plan2/*.sql`):** Five individual dbt macro files (one per DuckDB macro: uncapped rate, PMR-capped rate, HMRC PAYE monthly deduction, threshold uprating, and the monthly simulator) registered automatically in dbt on `on-run-start` and compiled into one `web/public/data/plan2_macros.sql` bundle for the browser — zero duplication.
- **Automated Testing (158 checks):** Every model has its own co-located `.yml` schema with explicit `config.materialized` and `refresh_strategy`, foreign-key `relationships` checks, domain-bound assertions, SCD2 contiguity tests, simulator accounting invariants, and exact reconciliation against every live GOV.UK interest and SLC PAYE worked example.

### 3. Semantic Layer (`semantic/`)
Mirrors the three-tier Malloy layout used in production analytics platforms (`001_bases → 002_transforms → 003_models → index.malloy`), reading **exclusively from the public dbt marts**:
- `001_bases/marts/`: Thin 1-line base bindings to the exported mart Parquets.
- `002_transforms/`: Reusable derived Malloy rollups (`ons_macro_annual.malloy`).
- `003_models/`: Curated consumer models with `primary_key`, `#(doc)` annotations, duration-weighted SCD2 measures, and 7 governed analytical views — all validated via `cd semantic && npm run build`.

### 4. Interactive Browser App (`web/`)
Everything runs client-side at **£0/month** on Cloudflare Workers Static Assets:
- **Instant first paint:** Loads precomputed `default_snapshot.json` immediately, then hydrates **DuckDB-WASM** in the background with the exact same Plan 2 DuckDB macros compiled from [`dbt/macros/plan2/`](../dbt/macros/plan2/).
- **Pure PAYE baseline (top half):** 3 plain-English questions (`current balance`, `graduation year`, `current salary`) → 3 scenario cards categorized as **Graduate tax**, **Payment trap**, or **Cleared early** → 1 Apache ECharts projection to the Debt Wipe date.
- **Voluntary Overpayments decision tool (bottom half):** Instant `<1ms` break-even solver (minimum extra `£/mo` to beat PAYE only), dynamic situational quick-test presets (`2× PAYE`, `20% lump`, combo, `Pay off today`), time-saved + real/cash savings cards, and an auto-zoomed 2-line comparison chart.

---

## Automated Refreshes & Why We Skip Google Cloud Storage (GCS)

```mermaid
flowchart TD
  CRON["GitHub Actions Weekly Cron\n(Thursdays 09:00 UTC)"] --> FETCH["Fetch GOV.UK + ONS\n+ ruff + pytest"]
  FETCH --> DIFF{"Upstream SHAs\nchanged?"}
  DIFF -- "No" --> STOP["Exit cleanly\n(0 file churn, 0 PRs)"]
  DIFF -- "Yes" --> BUILD["dbt build (158 checks)\n+ export marts & macros\n+ Malloy build\n+ Vite web build"]
  BUILD --> PR["Open Review PR\n(auto-files GitHub Issue on failure)"]
```

- **Why weekly Thursdays (`0 9 * * 4`) instead of Airflow or Cloud Scheduler:** ONS releases UK earnings (LMS) on Tuesdays and inflation (MM23) on the 3rd Wednesday of each month; GOV.UK updates thresholds on 6 April and interest rates on 1 September. A weekly Thursday GitHub Actions cron catches every release within 24–48 hours at **£0/month**, short-circuits cleanly when upstream hashes haven't changed (so zero empty PRs), and opens a GitHub Issue automatically if any upstream page breaks our parsers.
- **Why no Google Cloud Storage (GCS) bucket:** All published mart Parquets combined are **~26 KB** (normalized Parquets ~30 KB) and refresh only ~12–14 times per year. Storing them directly alongside the static Cloudflare Workers build guarantees atomic deploys (code + SQL macros + data always match), PR diff review, instant `git revert`, and **zero extra cloud credentials or billing**. Object storage (ideally **Cloudflare R2** inside the same account, or GCS if querying from BigQuery) only becomes worthwhile if datasets grow to tens/hundreds of MB, refresh daily/hourly, or serve external warehouse consumers.

---

## Interactive Codebase Map (Floorplan)

A local interactive codebase map is configured via [Floorplan](https://github.com/haydenschmitty/floorplan) in `floorplan/` (gitignored by design). To explore or refresh it locally:

```bash
node floorplan/serve.mjs
```
