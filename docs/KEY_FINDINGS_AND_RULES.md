# Key Findings & Design Rules (Plain English)

A plain-English record of the real-world UK Plan 2 quirks, data discoveries, and modelling decisions shaping this app.

---

## 1. Why One Forecast Line Isn't Honest Over 30 Years
Plan 2 student loans run for up to **30 years** (wiped 30 years after the April following graduation). Over three decades, modest differences in pay rises or inflation don't just nudge the final number slightly — they completely flip whether you clear the debt early or pay 9% of your salary above the threshold for 30 years until write-off.

Because nobody can predict 30 years of UK pay rises or inflation, this app shows **three clear macro regimes** — **Low Pay · High Inflation**, **Average**, and **Strong Pay · Low Inflation** — rather than pretending a single line is accurate.

---

## 2. Why We Couple Real Wage Growth & Inflation (Instead of Mixing Uncoupled Percentiles)
Our three brackets come directly from **20 years of official ONS data (2006–2026, 251 months)**:
- **Real UK Wage Growth** (`ONS KAC3 − ONS L55O`, 15th / 50th / 85th percentiles: `−1.4%`, `+0.5%`, `+2.1%` per year)
- **CPIH Inflation** (`ONS L55O`, 75th / 50th / 25th percentiles: `3.4%`, `2.5%`, `1.8%`)
- **RPI Inflation** (`ONS CZBH` — legally sets Plan 2 interest, 75th / 50th / 25th percentiles: `4.5%`, `3.4%`, `2.5%`)

**Why coupling matters:** Earlier, pairing uncoupled 10th-percentile nominal wage growth (`+0.8%`) with 90th-percentile CPIH (`4.6%`) accidentally simulated a 25-year economic collapse where real salaries shrank by `-3.8%/yr` until falling below the repayment threshold. Coupling real wage growth directly to each scenario's CPIH inflation produces honest, historically grounded regimes — and calling them literally what they are (**Low Pay · High Inflation**, **Average**, **Strong Pay · Low Inflation**) instead of vague *"Pessimistic / Optimistic"* labels eliminates confusion:

| Scenario | Nominal Pay Growth (Real vs. CPIH) | Future RPI | CPIH Deflator |
|---|---|---|---|
| **Low Pay · High Inflation** | `+2.1% / yr` *(−1.4% real)* | `4.5%` | `3.4%` |
| **Average (ONS Median)** | `+3.0% / yr` *(+0.5% real)* | `3.4%` | `2.5%` |
| **Strong Pay · Low Inflation** | `+3.9% / yr` *(+2.1% real)* | `2.5%` | `1.8%` |

Showing **Est. salary at payoff/write-off** right on each card also makes the Plan 2 trade-off immediately honest: when *Strong Pay · Low Inflation* repays more total money, you can see straight away it's because your salary climbed much higher.

---

## 3. Why a Threshold Freeze Is NOT Simply "Pessimistic"
Freezing the £29,385 repayment threshold pulls in **opposite directions** depending on what you earn:
- **If you are on track to hit the 30-year write-off:** A frozen threshold is **strictly worse**. More of your salary gets pulled into the 9% repayment band every month for 30 years, costing you £10k–£20k+ extra without ever clearing the loan.
- **If you earn enough to clear the loan early:** A frozen threshold **actually cuts total lifetime interest paid**. Higher mandatory monthly deductions eat into the principal faster and finish the loan sooner — even though it reduces your monthly take-home pay today.

Because "Frozen permanently" actually helps high earners pay less total interest, baking it into the **Pessimistic** scenario works backwards for higher salaries.

**Decision:** Keep the **Threshold Rule** as its own separate top-level toggle (**Frozen to Apr 2030** *(current UK policy)* | **Frozen permanently** | **Rises from Apr 2027**) applied equally across all three lines so you can test government policy cleanly on its own.

---

## 4. The Plan 2 "Write-Off Paradox"
If your loan is going to be wiped after 30 years, **slower salary growth often means you repay *less* total money to SLC** than under faster salary growth — simply because 9% of a smaller salary adds up to less cash over 30 years.

That does *not* mean slower pay growth is good (you take home far less overall!). Showing all three lines side-by-side — with estimated salary at payoff/write-off on every card and a plain-English callout whenever this happens — prevents users from misreading a smaller repayment figure under *Low Pay · High Inflation* as a "better" outcome.

---

## 5. Why "Today's Money (CPIH)" Is the Default
£80,000 repaid across 2027–2051 is not worth £80,000 today. Defaulting to **Today's Money** (deflated using **CPIH**, the UK's headline measure of consumer purchasing power) gives an honest sense of what repayments actually feel like.

Separating **RPI** (which legally sets Plan 2 interest) from **CPIH** (which measures real living costs) also captures a real UK quirk: RPI historically runs ~0.9–1.2 percentage points higher than CPIH, so even someone charged "RPI only" still pays a small real-terms interest rate.

---

## 6. Real-World SLC Portal Quirks (Verified Against Live Account Statements)
- **No "Total repaid lifetime" on the SLC login screen:** Your SLC dashboard only displays your **current balance** and repayments made **since 6 April of the current tax year** (getting a lifetime sum requires opening every historical annual PDF statement). Therefore the app asks only for the 3 numbers you actually know (`Current balance`, `Graduation year`, `Current salary`), labels results honestly as **Remaining to repay (from today)**, and keeps *"Already repaid before today?"* optional inside the assumptions drawer.
- **Mid-year interest rate display:** During the tax year (April–March), SLC displays base RPI (`4.1%`) on your dashboard and retroactively adds the income-based sliding scale (up to `RPI + 3%`, currently capped at `6.0%` by the Prevailing Market Rate cap through Aug 2027) once HMRC confirms your annual income after April.
- **Whole-pound HMRC PAYE rounding:** Monthly PAYE deductions are rounded **down** to the nearest whole pound (`FLOOR(9% × (monthly_pay − FLOOR(threshold / 12)))`), verified in our dbt tests against all 6 official SLC portal examples (`£2,448 → £0` up to `£5,000 → £229`).

---

## 7. Outcome Categories & The Plan 2 "Payment Trap"
Every Plan 2 projection falls into one of **three real-world outcome categories** — and knowing which one you're in directly answers whether voluntary overpayments make sense:

| Category | What Happened | What It Means for Overpayments |
|---|---|---|
| **Graduate tax** | Debt is written off at 30 years having repaid **less** than today's balance (in today's £). | **Don't overpay.** Voluntary payments are non-refundable and simply shrink the amount the government would have written off. |
| **Payment trap** | Debt is **still written off at 30 years**, *yet* compounding interest (`RPI + up to 3%`) causes you to repay **more** than today's balance. | **The key danger zone to test.** Small overpayments get wasted in the write-off, *but* a large enough lump sum or monthly extra can break you out into **Escaped trap (early payoff)** and save thousands in interest. |
| **Cleared early** | Loan clears in full before the 30-year write-off. | **Overpayments save real interest.** Every extra £1 cuts future compounding interest directly (worth weighing against ISA/mortgage returns). |

Running an overpayment across all three macro regimes simultaneously — alongside a dotted `Average (PAYE Only)` baseline on the chart — shows immediately whether an overpayment **escapes the payment trap** or gets swallowed by the write-off.
