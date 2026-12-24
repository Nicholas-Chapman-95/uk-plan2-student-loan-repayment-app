# UK Plan 2 Student Loan Repayment Estimator

An end-to-end, **£0/month** public data product built across all four layers of the modern analytics stack (**Ingestion → dbt/DuckDB → Malloy → Browser Data App**) to help UK Plan 2 graduates see whether they face a **graduate tax**, a **payment trap**, or an **early payoff** — and whether voluntary overpayments save money or get burned into the 30-year write-off.

**[Launch Live Calculator →](https://nick-chapman.co.uk/projects/student-loan/)** · **[Interactive Codebase Map (Floorplan) →](https://nick-chapman.co.uk/projects/student-loan/architecture.html)** · **[Plain-English Architecture](docs/ARCHITECTURE.md)** · **[ADRs](docs/adr/README.md)**

---

## Why This Exists

Most UK student loan calculators output a single line built on static, arbitrary assumptions. In reality, Plan 2 outcomes flip sharply with small changes in UK wage growth, RPI inflation, and threshold freezes — creating a real **payment trap** where middle-to-upper earners repay *more* than their starting balance yet still get hit with a write-off decades later.

This project combines **live official GOV.UK Plan 2 rules** and **20 years of official ONS pay and inflation data** inside an audited analytics pipeline, then ships the exact same DuckDB SQL math directly into the browser via **DuckDB-WASM**:

- **3 plain-English inputs:** current balance, graduation year, and current salary (with editable assumptions tucked away).
- **3 coupled 20-year ONS economic regimes:** **Low Pay · High Inflation**, **Average (ONS Median)**, and **Strong Pay · Low Inflation** — derived directly in SQL from 240 months of real UK data.
- **Honest outcome labels:** classifies each scenario as **Graduate tax**, **Payment trap**, or **Cleared early**, separating statutory **RPI** (sets loan interest) from **CPIH** (deflates into Today's £).
- **Voluntary overpayment decision workbench:** solves the exact minimum extra monthly payment needed to beat PAYE only in `<1ms`, offers dynamic situational presets (`2× PAYE`, `20% lump`, `Pay off today`), highlights time saved alongside real/cash savings, and plots an auto-zoomed 2-line comparison chart.

Read the full [Product Thesis](docs/PRODUCT_THESIS.md) and [UK Plan 2 Rules & Findings](docs/KEY_FINDINGS_AND_RULES.md).

---

## Architecture at a Glance

```mermaid
flowchart LR
  SRC["Official UK Sources\nGOV.UK Content API (3)\nONS JSON Series (5)"] --> L1["Layer 1: Ingestion\nPython + Weekly GitHub Cron\nRetries, Arrow schemas, 12 tests"]
  L1 --> L2["Layer 2: dbt Core + DuckDB\nSources → Staging → Intermediate → 4 Marts\n+ 5 Single-File Plan 2 Macros (158 checks)"]
  L2 -->|4 Public Mart Parquets| L3["Layer 3: Malloy Semantic Layer\n001_bases → 002_transforms → 003_models\n7 validated historical views"]
  L2 -->|4 Mart Parquets + Compiled SQL Macros| L4["Layer 4: Browser Data App\nDuckDB-WASM + Apache ECharts\nCloudflare Workers Static Assets (£0/mo)"]
```

| Layer | Folder | Responsibility | Automated Checks |
| --- | --- | --- | --- |
| **1. Ingestion** | [`ingestion/`](ingestion/) | Fetches live GOV.UK Plan 2 thresholds, interest rates/PMR caps, worked examples, and 5 ONS monthly series (`CZBH`, `CHAW`, `L55O`, `L522`, `KAC3`) with retries, CDID checks, cross-page verification, and atomic Parquet writes | `ruff` + **12 `pytest` tests** (incl. adversarial & rollover-safe invariants) |
| **2. Warehouse & Shared Math** | [`dbt/`](dbt/) | Strict `sources → 1:1 staging views → intermediate views → 4 full-refresh mart tables`, plus **5 single-file Plan 2 DuckDB macros** in `dbt/macros/plan2/` shared identically with the browser | **158 `dbt build` checks** (incl. live GOV.UK worked-example & simulator invariant tests) |
| **3. Semantic Layer** | [`semantic/`](semantic/) | Three-tier Malloy (`001_bases → 002_transforms → 003_models → index.malloy`) built strictly over the 4 public marts with duration-weighted SCD2 metrics | **7/7 Malloy views** compiled & executed on CI |
| **4. Browser Data App** | [`web/`](web/) | Instant first-paint snapshot + live in-browser **DuckDB-WASM** simulation, `<1ms` break-even solver, Apache ECharts, and WCAG AA warm editorial UI | Production Vite build + zero-error browser verification |

---

## Key Engineering Decisions (ADRs)

Full write-ups live in [`docs/adr/`](docs/adr/README.md):

1. **[ADR-001 — Single-source DuckDB SQL macros for dbt & DuckDB-WASM](docs/adr/001-duckdb-wasm-and-single-source-dbt-macros.md):** Why we put 1 macro per file in `dbt/macros/plan2/` and compile them into one browser bundle instead of duplicating loan math in JavaScript or precomputing a synthetic grid.
2. **[ADR-002 — Weekly GitHub Actions cron & Cloudflare Static Assets over Airflow and GCS](docs/adr/002-github-actions-cron-over-airflow-and-gcs.md):** Why a 26 KB dataset updated ~14×/year uses a Thursday GitHub Actions cron with SHA-256 short-circuiting, PR diffs, and failure issues instead of an always-on orchestrator or cloud bucket.
3. **[ADR-003 — Strict dbt layering & Malloy over public marts only](docs/adr/003-strict-dbt-and-malloy-layer-boundaries.md):** Why every downstream consumer reads strictly from the 4 public marts, and how responsibilities split cleanly between Malloy and recursive DuckDB macros.
4. **[ADR-004 — Coupled 20-year ONS regimes & separating RPI from CPIH](docs/adr/004-coupled-ons-regimes-and-rpi-vs-cpih.md):** Why independent "Pessimistic/Optimistic" assumptions mislead Plan 2 borrowers and how separating RPI (interest) from CPIH (Today's £) exposes the payment trap honestly.

---

## Repository Map

Every file is intentionally scoped to one clear responsibility:

```text
├── .github/workflows/
│   ├── ci.yml                              # Full 4-layer CI on push & PR
│   └── refresh-data.yml                    # Weekly Thursday 09:00 UTC data refresh + PR + failure Issue
├── ingestion/
│   ├── fetch_sources.py                    # Retrying HTTP fetcher + atomic file writer
│   ├── govuk/                              # Modular GOV.UK parsers (common, thresholds, interest_rates, worked_examples)
│   ├── parse_ons.py                        # ONS MM23/LMS parser with CDID & missing-marker guards
│   ├── run_ingestion.py                    # Explicit Arrow schemas, validate-all-before-write, SHA diff output
│   └── tests/                              # Rollover-safe parser, adversarial, and SQL macro parity tests
├── dbt/
│   ├── macros/
│   │   ├── register_plan2_macros.sql       # on-run-start hook registering all 5 DuckDB macros
│   │   └── plan2/                          # 5 single-file Plan 2 DuckDB macros + _plan2__macros.yml
│   ├── models/
│   │   ├── staging/{govuk,ons}/            # Declared sources + pure 1:1 cleaning views
│   │   ├── intermediate/                   # Pivots, threshold joins, SCD Type 2 policy stitching
│   │   └── marts/                          # 4 public full-refresh tables (dim_plan2_*, fct_ons_*, dim_ons_macro_regimes)
│   ├── tests/                              # GOV.UK interest/PAYE reconciliation, domain bounds, simulator invariants
│   └── scripts/                            # bundle_macros.py, build_snapshot.py, export_artifacts.py
├── semantic/
│   ├── 001_bases/marts/                    # Thin 1:1 bindings to the 4 public dbt mart Parquets
│   ├── 002_transforms/uk_macro/            # Annual ONS macro rollups
│   ├── 003_models/{plan2,uk_macro}/        # Governed models, duration-weighted metrics, 7 views
│   └── index.malloy                        # Public semantic layer entrypoint
├── web/
│   ├── index.html                          # Accessible calculator page
│   ├── cloudflare.config.ts                # Cloudflare Workers Static Assets route (/projects/student-loan*)
│   ├── public/architecture.html            # Standalone interactive Floorplan codebase map
│   └── src/
│       ├── styles/                         # tokens.css, shell.css, components.css, main.css
│       └── js/
│           ├── engine/                     # duckdb-client.js, breakeven-solver.js, summarize.js
│           ├── views/                      # baseline-cards, baseline-chart, overpayment-cards, overpayment-chart, calculator
│           ├── ui/                         # chrome.js, controls.js
│           ├── state.js                    # Defaults, currency/date formatters, theme palette
│           └── main.js                     # Thin bootstrap & debounced live recalculation loop
└── docs/
    ├── ARCHITECTURE.md                     # Plain-English walkthrough + Mermaid diagrams
    ├── PRODUCT_THESIS.md                   # Core problem statement & decision framework
    ├── KEY_FINDINGS_AND_RULES.md           # Verified UK Plan 2 rules & empirical findings
    └── adr/                                # Architecture Decision Records (001–004)
```

---

## Running Locally

**Prerequisites:** Python 3.13 + [`uv`](https://docs.astral.sh/uv/), Node.js 22+.

```bash
# 1. Layer 1 — Fetch official GOV.UK & ONS endpoints, lint, and run unit tests
uv sync
uv run ruff check ingestion/ dbt/scripts/
uv run python -m ingestion.run_ingestion
uv run pytest -v

# 2. Layer 2 — Build dbt models (158 checks) & export 4 mart Parquets + compiled macros + snapshot
mkdir -p data/warehouse
(cd dbt && uv run dbt build --profiles-dir .)
uv run python dbt/scripts/export_artifacts.py

# 3. Layer 3 — Compile & execute all 7 Malloy semantic views
(cd semantic && npm install && npm run build)

# 4. Layer 4 — Start local dev server (http://localhost:4322/)
(cd web && npm install && npm run dev)
```

To deploy the standalone static Worker to Cloudflare:

```bash
(cd web && npm run deploy)
```

---

## Official Data Sources

- [GOV.UK — How interest is calculated (Plan 2)](https://www.gov.uk/guidance/how-interest-is-calculated-plan-2)
- [GOV.UK — Previous annual repayment thresholds](https://www.gov.uk/guidance/previous-annual-repayment-thresholds)
- [GOV.UK — Repaying your student loan](https://www.gov.uk/repaying-your-student-loan/what-you-pay)
- [ONS — RPI (`CZBH`, `CHAW`), CPIH (`L55O`, `L522`), and Average Weekly Earnings (`KAC3`)](https://www.ons.gov.uk/economy/inflationandpriceindices/timeseries/czbh/mm23/data)

> Educational model using official UK public data — not financial advice.
