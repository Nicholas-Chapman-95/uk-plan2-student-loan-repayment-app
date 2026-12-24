# UK Plan 2 Student Loan Repayment Estimator

A data app to help people on a UK Plan 2 student loan understand:

- When they will pay off the loan (or whether it will be wiped before then)
- Whether they should make overpayments, and how much they will save

**[Live calculator →](https://nick-chapman.co.uk/projects/student-loan/)** · **[Interactive codebase map →](https://nick-chapman.co.uk/projects/student-loan/architecture.html)** · **[Architecture notes](docs/ARCHITECTURE.md)** · **[ADRs](docs/adr/README.md)**

[![UK Plan 2 Student Loan Repayment Estimator screenshot](docs/images/app-preview.png)](https://nick-chapman.co.uk/projects/student-loan/)

---

## Why I built this

Most UK student loan calculators give you one line built on guessed growth rates. With Plan 2 loans, small shifts in UK wage growth, RPI inflation, and threshold freezes flip whether you clear the balance early, treat it like a 9% graduate tax, or land in a **payment trap** where you repay more than your starting balance and still hit the 30-year write-off.

This project pulls live official GOV.UK Plan 2 rules and 20 years of ONS pay and inflation data into dbt and DuckDB, checks the loan math against GOV.UK's own worked examples, and runs the exact same SQL macros directly in your browser.

### What the app covers
- **Three inputs up front:** current Student Finance balance, graduation year, and annual salary (with editable assumptions in a collapsible drawer).
- **Three ONS economic scenarios:** Low Pay / High Inflation, Average (ONS Median), and Strong Pay / Low Inflation, calculated in SQL from 240 monthly ONS readings rather than arbitrary presets.
- **RPI vs. CPIH:** uses statutory RPI to calculate loan interest and CPIH to deflate future payments into today's money (with a toggle back to nominal pounds).
- **Overpayment comparison:** calculates the minimum extra monthly payment needed to beat standard PAYE repayments, shows how many years earlier the balance clears, and plots PAYE-only vs. overpayment totals side by side.

More background in [docs/PRODUCT_THESIS.md](docs/PRODUCT_THESIS.md) and [docs/KEY_FINDINGS_AND_RULES.md](docs/KEY_FINDINGS_AND_RULES.md).

---

## How it works

```mermaid
flowchart LR
  SRC["Official UK Data\nGOV.UK Content API (3 pages)\nONS JSON (5 monthly series)"] --> L1["1. Ingestion\nPython + weekly GitHub Actions\nRetries, Arrow schemas, 12 tests"]
  L1 --> L2["2. Modelling & Shared Math\ndbt Core + DuckDB\n4 public marts + 5 Plan 2 macros (158 checks)"]
  L2 -->|4 Mart Parquets| L3["3. Semantic Layer\nMalloy (bases → transforms → models)\n7 validated historical views"]
  L2 -->|4 Mart Parquets + Compiled Macros| L4["4. Web App\nDuckDB-WASM + Apache ECharts\nHosted on Cloudflare Workers"]
```

| Layer | Folder | What it does | Checks |
| --- | --- | --- | --- |
| **1. Ingestion** | [`ingestion/`](ingestion/) | Fetches GOV.UK Plan 2 thresholds, interest rates, PMR caps, worked examples, and 5 ONS series (`CZBH`, `CHAW`, `L55O`, `L522`, `KAC3`) with retries, series-code checks, cross-page verification, and atomic Parquet writes | `ruff` + 12 `pytest` tests |
| **2. dbt & DuckDB** | [`dbt/`](dbt/) | Declared sources, 1:1 staging views, intermediate joins and SCD Type 2 policy timelines, 4 full-refresh mart tables, and 5 single-file DuckDB macros in `dbt/macros/plan2/` | 158 `dbt build` checks (incl. live GOV.UK worked examples) |
| **3. Semantic layer** | [`semantic/`](semantic/) | Three-tier Malloy (`001_bases → 002_transforms → 003_models → index.malloy`) reading strictly from the 4 public marts | 7/7 Malloy views validated |
| **4. Web app** | [`web/`](web/) | Precomputed default snapshot for instant load, live in-browser DuckDB-WASM projections using the compiled dbt macros, `<1ms` break-even solver, and Apache ECharts | Production Vite build |

---

## Architecture decisions

Short write-ups on the main trade-offs live in [`docs/adr/`](docs/adr/README.md):

1. **[ADR-001: Single-source DuckDB macros for dbt and DuckDB-WASM](docs/adr/001-duckdb-wasm-and-single-source-dbt-macros.md)** — keeping one copy of the Plan 2 math in `dbt/macros/plan2/` and compiling it for the browser instead of duplicating formulas in JavaScript or precomputing a giant grid.
2. **[ADR-002: Weekly GitHub Actions refresh over Airflow and GCS](docs/adr/002-github-actions-cron-over-airflow-and-gcs.md)** — matching the orchestration to the data (26 KB updated ~14 times a year), using SHA diffing, PR reviews, and auto-filed failure issues.
3. **[ADR-003: Strict dbt layering and Malloy over marts only](docs/adr/003-strict-dbt-and-malloy-layer-boundaries.md)** — keeping staging 1:1, reading marts only downstream, and splitting historical Malloy views from recursive SQL cashflow macros.
4. **[ADR-004: Coupled 20-year ONS scenarios and RPI vs. CPIH](docs/adr/004-coupled-ons-regimes-and-rpi-vs-cpih.md)** — deriving scenarios from coupled real-wage quantiles instead of independent extremes, and separating interest-rate inflation (RPI) from buying-power deflation (CPIH).

---

## Repo layout

```text
├── .github/workflows/
│   ├── ci.yml                              # Full 4-layer CI on push and PR
│   └── refresh-data.yml                    # Weekly Thursday 09:00 UTC check + PR + failure issue
├── ingestion/
│   ├── fetch_sources.py                    # Retrying HTTP fetcher and atomic writer
│   ├── govuk/                              # Split GOV.UK parsers (common, thresholds, interest_rates, worked_examples)
│   ├── parse_ons.py                        # ONS MM23/LMS parser with series-code and missing-value checks
│   ├── run_ingestion.py                    # Explicit Arrow schemas, validate-before-write, SHA change detection
│   └── tests/                              # Parser regression, adversarial, and SQL macro tests
├── dbt/
│   ├── macros/
│   │   ├── register_plan2_macros.sql       # on-run-start hook registering all 5 DuckDB macros
│   │   └── plan2/                          # 5 single-file Plan 2 DuckDB macros + _plan2__macros.yml
│   ├── models/
│   │   ├── staging/{govuk,ons}/            # Declared sources + 1:1 cleaning views
│   │   ├── intermediate/                   # Pivots, threshold joins, SCD Type 2 policy intervals
│   │   └── marts/                          # 4 public tables (dim_plan2_*, fct_ons_*, dim_ons_macro_regimes)
│   ├── tests/                              # GOV.UK interest/PAYE reconciliation, domain bounds, simulator invariants
│   └── scripts/                            # bundle_macros.py, build_snapshot.py, export_artifacts.py
├── semantic/
│   ├── 001_bases/marts/                    # 1:1 bindings to the 4 public dbt mart Parquets
│   ├── 002_transforms/uk_macro/            # Annual ONS macro rollups
│   ├── 003_models/{plan2,uk_macro}/        # Models, duration-weighted metrics, 7 views
│   └── index.malloy                        # Semantic layer entrypoint
├── web/
│   ├── index.html                          # Calculator page
│   ├── cloudflare.config.ts                # Cloudflare Workers route (/projects/student-loan*)
│   ├── public/architecture.html            # Exported interactive Floorplan codebase map
│   └── src/
│       ├── styles/                         # tokens.css, shell.css, components.css, main.css
│       └── js/
│           ├── engine/                     # duckdb-client.js, breakeven-solver.js, summarize.js
│           ├── views/                      # baseline-cards, baseline-chart, overpayment-cards, overpayment-chart, calculator
│           ├── ui/                         # analytics.js, chrome.js, controls.js
│           ├── state.js                    # Defaults, formatters, chart palette
│           └── main.js                     # Bootstrap and debounced live recalculation
└── docs/
    ├── ARCHITECTURE.md                     # Plain-English walkthrough and Mermaid diagrams
    ├── PRODUCT_THESIS.md                   # Problem statement and decision framework
    ├── KEY_FINDINGS_AND_RULES.md           # UK Plan 2 rules and findings
    └── adr/                                # Architecture Decision Records (001–004)
```

---

## Running locally

**Requirements:** Python 3.13 + [`uv`](https://docs.astral.sh/uv/), Node.js 22+.

```bash
# 1. Fetch official GOV.UK & ONS data, lint, and run tests
uv sync
uv run ruff check ingestion/ dbt/scripts/
uv run python -m ingestion.run_ingestion
uv run pytest -v

# 2. Build dbt models (158 checks) and export marts, compiled macros, and snapshot
mkdir -p data/warehouse
(cd dbt && uv run dbt build --profiles-dir .)
uv run python dbt/scripts/export_artifacts.py

# 3. Validate all 7 Malloy views
(cd semantic && npm install && npm run build)

# 4. Run the web app locally (http://localhost:4322/)
(cd web && npm install && npm run dev)
```

Deploy the static Worker to Cloudflare:

```bash
(cd web && npm run deploy)
```

---

## Official data sources

- [GOV.UK: How interest is calculated (Plan 2)](https://www.gov.uk/guidance/how-interest-is-calculated-plan-2)
- [GOV.UK: Previous annual repayment thresholds](https://www.gov.uk/guidance/previous-annual-repayment-thresholds)
- [GOV.UK: Repaying your student loan](https://www.gov.uk/repaying-your-student-loan/what-you-pay)
- [ONS: RPI (`CZBH`, `CHAW`), CPIH (`L55O`, `L522`), and Average Weekly Earnings (`KAC3`)](https://www.ons.gov.uk/economy/inflationandpriceindices/timeseries/czbh/mm23/data)

> Educational model using official UK public data, not financial advice.
