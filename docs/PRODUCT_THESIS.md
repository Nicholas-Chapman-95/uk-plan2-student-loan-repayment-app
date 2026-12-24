# Product Thesis — Visibility Into the UK Plan 2 Payment Trap & Overpayment Risk

## Core Mission

This app exists to help anyone with a **UK Plan 2 student loan** combine transparent macroeconomic assumptions with their own personal circumstances (`current balance`, `graduation year`, `current salary`) to answer two practical questions:

1. **Get clear visibility into the Plan 2 "payment trap":** See whether you are heading for a *Graduate tax* write-off (repaying less than your current balance), a **Payment trap** (repaying *more* than your current balance, yet compounding interest still pushes you into the 30-year write-off), or **Clearing early** in full.
2. **Decide whether voluntary overpayments are worth it — given your personal risk tolerance:** Test one-off lump sums and/or extra monthly payments to see:
   - What **minimum extra monthly payment** is needed to actually bring total repayments down below PAYE-only (or whether *no* amount can beat PAYE-only).
   - How many **years earlier** you become debt-free (freeing up 9% of monthly pay above the threshold) and how much **real & raw cash interest** you save.
   - The **asymmetric downside risk**: SLC voluntary repayments are **non-refundable**, so overpaying in the middle "payment trap" zone can save thousands if pay rises stay strong — or lose thousands into write-off if pay growth stalls or you don't overpay enough to break out.

Ultimately, Plan 2 overpayments aren't a single right-or-wrong formula — they are a **worth-it + risk-tolerance decision**. Showing all three macro regimes side-by-side makes the upside, downside, and tipping point impossible to miss.

---

## Why Single-Line Calculators Hide the Risk

Most Plan 2 calculators plug in one fixed guess for inflation and pay growth and print a single confident-looking number (*"You'll pay off £68,412 in Oct 2039"*). Over a **30-year** income-contingent loan, three factors outside any borrower's control swing the outcome completely:

1. **Future UK Wage Growth:** Drives how fast salary pulls away from the repayment threshold (triggering 9% PAYE deductions) and moves you up the sliding interest scale.
2. **Future RPI vs. CPIH Inflation:** Plan 2 interest is legally anchored to **March RPI** (`RPI` to `RPI + 3%`, subject to temporary Prevailing Market Rate caps), while real purchasing power tracks **CPIH**.
3. **Government Threshold Policy:** Multi-year freezes to the lower threshold (`£29,385` frozen until April 2030) pull more salary into the 9% repayment band — which pulls in *opposite* directions depending on whether you clear early (cuts total interest) or hit write-off (increases lifetime cost).

---

## Our Approach: Three Coupled 20-Year ONS Regimes + Independent Policy Toggle

Rather than pretending to predict one future, the app brackets **three historically grounded UK regimes** derived directly from **20 years of official ONS data (2006–2026)** — coupling real wage growth (`KAC3 − L55O`) with CPIH (`L55O`) and RPI (`CZBH`) so pay growth stays economically realistic relative to inflation:

| Regime | Nominal Pay Growth (Real vs. CPIH) | Future RPI | CPIH Deflator |
|---|---|---|---|
| **Low Pay · High Inflation** | `+2.1% / yr` *(−1.4% real)* | `4.5%` | `3.4%` |
| **Average (ONS Median)** | `+3.1% / yr` *(+0.6% real)* | `3.4%` | `2.5%` |
| **Strong Pay · Low Inflation** | `+3.9% / yr` *(+2.1% real)* | `2.5%` | `1.8%` |

Government **Threshold policy** (`Frozen → Apr 2030` default | `Frozen permanently` | `Rises from Apr 2027`) sits separately inside **Adjust assumptions** and applies equally to all three lines so fiscal drag can be stress-tested cleanly on its own.

---

## The Three Plan 2 Outcome Categories

| Category | What Happens on Standard 9% PAYE | Overpayment & Risk Takeaway |
|---|---|---|
| **Graduate tax** | Written off at 30 years having repaid **less** than today's balance. | Overpaying almost always loses money (extra cash just shrinks the write-off). |
| **Payment trap** | Written off at 30 years **yet you still repay more than today's balance**. | High-sensitivity risk zone: small overpayments get lost in write-off, while a big enough lump sum or monthly extra can break out early and save thousands. |
| **Cleared early** | Loan clears in full before the 30-year write-off. | Every extra £1 cuts interest and moves your debt-free date forward — worth weighing against alternative returns (e.g. ISA/pension) and liquidity needs. |

---

## Roadmap

- **Current (Live Locally):**
  - Clean 3-question PAYE baseline (`Current balance`, `Graduation year`, `Current salary`) + outcome categories (`Graduate tax`, `Payment trap`, `Cleared early`) + 3-regime chart to the Debt Wipe date.
  - Dedicated **"Is it worth making extra repayments?"** section with live break-even minimum monthly overpayment solver, dynamic situational quick-test presets (`2× PAYE`, `20% lump`, combo, `Pay off today`), time-saved & real/cash savings cards, and an auto-zoomed 2-line comparison chart.
- **Potential Next Layers:**
  - **Overpay vs. ISA / Investing:** Compare overpaying the loan against investing the exact same extra cash at a configurable annual return (the other half of the *"is it worth it + risk tolerance"* decision!).
  - **Multi-plan support** (Plans 1, 4, 5, Postgraduate) if desired later.
