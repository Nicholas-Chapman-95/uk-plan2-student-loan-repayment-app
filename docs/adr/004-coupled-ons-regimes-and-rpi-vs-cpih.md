# ADR-004: Coupled 20-Year ONS Macro Regimes and Separating RPI from CPIH

- **Status:** Accepted
- **Date:** 2026-12-24

## Context
Most online UK student loan calculators show a single line with arbitrary hardcoded growth assumptions (e.g. "3% pay growth, 3% inflation"). Even worse, naive "Pessimistic vs. Optimistic" brackets often pick independent extreme percentiles — combining high pay with high inflation, or producing a confusing result where the "Optimistic" scenario makes the borrower pay far more money.

In addition, UK Plan 2 loans have a structural inflation wedge: **RPI** sets statutory loan interest, while **CPIH** measures real consumer purchasing power. Historically, RPI runs roughly 0.8–1.0 percentage points above CPIH.

## Decision
1. **Compute three economically coupled regimes directly in SQL (`dim_ons_macro_regimes`):**
   - Over the trailing **240 months (20 years)** of official ONS data (`fct_ons_macro_monthly`), calculate monthly real wage growth (`awe_yoy_pct - cpih_yoy_pct`).
   - Partition those 240 real historical UK months by real-wage quantiles (`p25` / median / `p75`) and read the **coupled** nominal pay growth, RPI, and CPIH medians within each real-wage regime:
     - **Low Pay · High Inflation** (squeezed real wages, higher RPI)
     - **Average (ONS Median)** (historical UK median)
     - **Strong Pay · Low Inflation** (positive real wages, lower RPI)
   - Label scenarios by their economic regime rather than vague "Pessimistic/Optimistic" labels, because higher pay can move a borrower out of write-off into paying more total cash.
2. **Separate Future RPI from Future CPIH:**
   - **Future RPI** drives statutory Plan 2 interest (`RPI` to `RPI + 3%`, capped by PMR when active).
   - **Future CPIH** deflates all future pounds into **"Today's £"** (the default display mode, with a one-click toggle to **Nominal £**).
3. **Classify outcomes honestly:**
   - **Graduate tax:** Written off at 30 years having repaid less than today's balance.
   - **Payment trap:** Written off at 30 years despite repaying *more* than today's balance because compounding interest outpaced PAYE deductions.
   - **Cleared early:** Paid off in full before the 30-year write-off.

## Consequences
- **Positive:** Borrowers immediately see why voluntary overpayments are asymmetric — saving money when you clear early or escape the payment trap, but permanently burning non-refundable cash if the loan still hits write-off.
- **Positive:** Showing projected payslip salary alongside its `"in today's £"` buying power prevents inflation deflation from looking like a bug.
- **Trade-off:** Historical 20-year ONS quantiles are empirical benchmarks, not guarantees of future UK policy or personal career progression (so all 9 macro assumptions and threshold-freeze policies remain editable in the collapsible drawer).
