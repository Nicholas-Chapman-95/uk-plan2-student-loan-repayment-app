# ADR-001: Single-Source DuckDB SQL Macros Compiled for Both dbt and DuckDB-WASM

- **Status:** Accepted
- **Date:** 2026-12-24

## Context
A UK Plan 2 repayment calculator has tricky statutory rules: sliding-scale interest between lower and upper thresholds, temporary Prevailing Market Rate (PMR) caps, whole-pound floored HMRC PAYE deductions, in-study interest rules before the April following graduation, and a 30-year write-off.

We considered three ways to run those calculations for visitors:
1. **Precompute a giant synthetic lookup grid in dbt** (e.g. balance × salary × graduation year × growth rate) and serve it as Parquet.
2. **Write the math twice:** SQL in dbt for testing, and a hand-ported JavaScript copy in the browser for interactivity.
3. **Define native DuckDB SQL macros once** inside `dbt/macros/plan2/` and run the exact same SQL in both `dbt-duckdb` tests and browser `DuckDB-WASM`.

## Decision
We chose **Option 3**:
- Each of the five DuckDB macros lives in its own dbt macro file under `dbt/macros/plan2/` (`plan2_uncapped_interest_rate_pct`, `plan2_effective_interest_rate_pct`, `plan2_monthly_paye_repayment`, `plan2_projected_threshold`, `simulate_plan2_monthly`).
- `dbt/macros/register_plan2_macros.sql` registers all five in DuckDB during `on-run-start`, so `dbt build` tests them directly against official GOV.UK worked examples and accounting invariants.
- `dbt/scripts/bundle_macros.py` renders those exact five dbt macros via Jinja2 into a single static file (`web/public/data/plan2_macros.sql`) fetched once by DuckDB-WASM in the browser.
- To keep first paint instant while DuckDB-WASM loads (~1s), `dbt/scripts/build_snapshot.py` precomputes one default snapshot (`default_snapshot.json`) using the exact same compiled macro bundle.
- For the break-even monthly overpayment finder (which tests up to 8 candidate monthly amounts per regime), `web/src/js/engine/breakeven-solver.js` runs a synchronous `<1ms` binary search directly over the exact monthly rate/threshold/salary schedule already returned by DuckDB-WASM rather than blocking the WASM worker with 38 recursive CTE calls.

## Consequences
- **Positive:** Exact mathematical parity between warehouse tests and live user projections, zero synthetic grid bloat, and arbitrary user inputs (any balance, salary, graduation year, lump sum, monthly overpayment, or custom macro override).
- **Positive:** One macro per file makes PR reviews and unit testing straightforward; `test_every_plan2_macro_file_is_registered_and_exported` prevents drift between dbt and the exported bundle.
- **Trade-off:** Updating a macro requires running `dbt/scripts/export_artifacts.py` to regenerate `web/public/data/plan2_macros.sql` (automated in CI and the weekly refresh workflow).
- **When to revisit:** Only if we ever move to a server-backed multi-user API or add non-DuckDB warehouse targets.
