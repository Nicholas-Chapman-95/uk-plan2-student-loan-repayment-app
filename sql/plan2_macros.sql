-- =============================================================================
-- Single Source of Truth: UK Plan 2 Student Loan DuckDB SQL Macros
-- Executed identically by:
--   1. dbt Core + dbt-duckdb (GOV.UK reconciliation tests)
--   2. DuckDB-WASM in the browser (live repayment projection)
-- =============================================================================

-- 1. Plan 2 Sliding-Scale Variable Interest Rate with Optional PMR Cap
--    Formula: min(cap, rpi + 3% * clamp((income - lower) / (upper - lower), 0, 1))
CREATE OR REPLACE MACRO plan2_uncapped_interest_rate_pct(
    annual_income,
    lower_threshold,
    upper_threshold,
    rpi_pct
) AS (
    rpi_pct + 3.0 * LEAST(
        1.0,
        GREATEST(
            0.0,
            (CAST(annual_income AS DOUBLE) - CAST(lower_threshold AS DOUBLE))
            / NULLIF(CAST(upper_threshold AS DOUBLE) - CAST(lower_threshold AS DOUBLE), 0.0)
        )
    )
);

CREATE OR REPLACE MACRO plan2_effective_interest_rate_pct(
    annual_income,
    lower_threshold,
    upper_threshold,
    rpi_pct,
    pmr_cap_pct
) AS (
    CASE
        WHEN pmr_cap_pct IS NOT NULL THEN
            LEAST(
                CAST(pmr_cap_pct AS DOUBLE),
                plan2_uncapped_interest_rate_pct(annual_income, lower_threshold, upper_threshold, rpi_pct)
            )
        ELSE
            plan2_uncapped_interest_rate_pct(annual_income, lower_threshold, upper_threshold, rpi_pct)
    END
);

-- 2. HMRC PAYE Monthly Repayment (whole-pound floored monthly threshold & whole-pound floored 9% deduction)
CREATE OR REPLACE MACRO plan2_monthly_paye_repayment(
    monthly_gross_income,
    annual_lower_threshold
) AS (
    FLOOR(
        0.09 * GREATEST(
            0.0,
            CAST(monthly_gross_income AS DOUBLE) - FLOOR(CAST(annual_lower_threshold AS DOUBLE) / 12.0)
        )
    )
);

-- 3. Threshold projection helper by UK tax year (6 April boundary)
CREATE OR REPLACE MACRO plan2_projected_threshold(
    base_threshold,
    tax_year,
    threshold_policy,
    threshold_growth_rate
) AS (
    CASE
        WHEN tax_year <= 2026 THEN CAST(base_threshold AS DOUBLE)
        WHEN threshold_policy = 'permanent_freeze' THEN CAST(base_threshold AS DOUBLE)
        WHEN threshold_policy = 'frozen_to_2030' THEN
            CASE
                WHEN tax_year <= 2029 THEN CAST(base_threshold AS DOUBLE)
                ELSE ROUND(CAST(base_threshold AS DOUBLE) * POWER(1.0 + CAST(threshold_growth_rate AS DOUBLE), tax_year - 2029) / 5.0) * 5.0
            END
        WHEN threshold_policy = 'indexed_2027' THEN
            ROUND(CAST(base_threshold AS DOUBLE) * POWER(1.0 + CAST(threshold_growth_rate AS DOUBLE), tax_year - 2026) / 5.0) * 5.0
        ELSE CAST(base_threshold AS DOUBLE)
    END
);

-- 4. Clean Monthly Plan 2 Repayment Trajectory (PAYE mandatory deductions, £0 voluntary overpayments)
--    Runs from p_start_date until either balance reaches £0 or the 30-year write-off April arrives.
CREATE OR REPLACE MACRO simulate_plan2_monthly(
    p_start_balance,
    p_start_salary,
    p_graduation_year,
    p_start_date,
    p_salary_growth,
    p_future_rpi,
    p_future_cpih,
    p_threshold_policy,
    p_threshold_growth,
    p_active_lower,
    p_active_upper,
    p_active_rpi_pct,
    p_active_cap_pct,
    p_active_cap_end_date
) AS TABLE (
    WITH RECURSIVE horizon AS (
        SELECT
            GREATEST(0.0, CAST(p_start_balance AS DOUBLE)) AS start_balance,
            GREATEST(0.0, CAST(p_start_salary AS DOUBLE)) AS start_salary,
            CAST(p_start_date AS DATE) AS start_date,
            -- First due to repay: April following graduation; write-off: 30 years after that April
            MAKE_DATE(CAST(p_graduation_year AS INTEGER) + 31, 4, 1) AS write_off_date,
            CAST(p_salary_growth AS DOUBLE) AS salary_growth,
            CAST(p_future_rpi AS DOUBLE) AS future_rpi,
            CAST(p_future_cpih AS DOUBLE) AS future_cpih,
            CAST(p_threshold_policy AS VARCHAR) AS threshold_policy,
            CAST(p_threshold_growth AS DOUBLE) AS threshold_growth,
            CAST(p_active_lower AS DOUBLE) AS active_lower,
            CAST(p_active_upper AS DOUBLE) AS active_upper,
            CAST(p_active_rpi_pct AS DOUBLE) AS active_rpi_pct,
            CAST(p_active_cap_pct AS DOUBLE) AS active_cap_pct,
            CAST(p_active_cap_end_date AS DATE) AS active_cap_end_date,
            GREATEST(
                0,
                CAST(
                    (CAST(p_graduation_year AS INTEGER) + 31 - EXTRACT(YEAR FROM CAST(p_start_date AS DATE))) * 12
                    + (4 - EXTRACT(MONTH FROM CAST(p_start_date AS DATE)))
                    AS INTEGER
                )
            ) AS total_months
    ),
    sim(
        step_month,
        month_date,
        tax_year,
        annual_salary,
        lower_threshold,
        upper_threshold,
        annual_interest_rate_pct,
        cpih_deflator,
        opening_balance,
        interest_added,
        paye_repayment,
        closing_balance,
        cum_repaid_nominal,
        cum_repaid_real,
        cum_interest_nominal,
        cum_interest_real,
        written_off_amount,
        is_write_off_month
    ) AS (
        SELECT
            0 AS step_month,
            h.start_date AS month_date,
            CASE WHEN EXTRACT(MONTH FROM h.start_date) >= 4 THEN EXTRACT(YEAR FROM h.start_date) ELSE EXTRACT(YEAR FROM h.start_date) - 1 END::INTEGER AS tax_year,
            h.start_salary AS annual_salary,
            h.active_lower AS lower_threshold,
            h.active_upper AS upper_threshold,
            plan2_effective_interest_rate_pct(
                h.start_salary, h.active_lower, h.active_upper, h.active_rpi_pct, h.active_cap_pct
            ) AS annual_interest_rate_pct,
            1.0::DOUBLE AS cpih_deflator,
            h.start_balance AS opening_balance,
            0.0::DOUBLE AS interest_added,
            0.0::DOUBLE AS paye_repayment,
            h.start_balance AS closing_balance,
            0.0::DOUBLE AS cum_repaid_nominal,
            0.0::DOUBLE AS cum_repaid_real,
            0.0::DOUBLE AS cum_interest_nominal,
            0.0::DOUBLE AS cum_interest_real,
            CASE WHEN h.total_months = 0 THEN h.start_balance ELSE 0.0 END AS written_off_amount,
            (h.total_months = 0) AS is_write_off_month
        FROM horizon h

        UNION ALL

        SELECT
            n.next_step,
            n.next_date,
            n.next_tax_year,
            n.next_salary,
            n.next_lower,
            n.next_upper,
            n.next_rate_pct,
            n.next_deflator,
            s.closing_balance,
            n.interest_amt,
            n.paye_amt,
            CASE WHEN n.is_wo THEN 0.0 ELSE GREATEST(0.0, s.closing_balance + n.interest_amt - n.paye_amt) END,
            s.cum_repaid_nominal + n.paye_amt,
            s.cum_repaid_real + n.paye_amt / n.next_deflator,
            s.cum_interest_nominal + n.interest_amt,
            s.cum_interest_real + n.interest_amt / n.next_deflator,
            CASE WHEN n.is_wo THEN GREATEST(0.0, s.closing_balance + n.interest_amt - n.paye_amt) ELSE 0.0 END,
            n.is_wo
        FROM sim s
        CROSS JOIN horizon h
        CROSS JOIN LATERAL (
            SELECT
                s.step_month + 1 AS next_step,
                CAST(h.start_date + INTERVAL (s.step_month + 1) MONTH AS DATE) AS next_date,
                CASE
                    WHEN EXTRACT(MONTH FROM (h.start_date + INTERVAL (s.step_month + 1) MONTH)) >= 4
                    THEN EXTRACT(YEAR FROM (h.start_date + INTERVAL (s.step_month + 1) MONTH))
                    ELSE EXTRACT(YEAR FROM (h.start_date + INTERVAL (s.step_month + 1) MONTH)) - 1
                END::INTEGER AS next_tax_year,
                (s.step_month + 1 = h.total_months) AS is_wo
        ) dt
        CROSS JOIN LATERAL (
            SELECT
                h.start_salary * POWER(1.0 + h.salary_growth, FLOOR((dt.next_step - 1) / 12.0)) AS next_salary,
                plan2_projected_threshold(h.active_lower, dt.next_tax_year, h.threshold_policy, h.threshold_growth) AS next_lower,
                plan2_projected_threshold(h.active_upper, dt.next_tax_year, h.threshold_policy, h.threshold_growth) AS next_upper,
                POWER(1.0 + h.future_cpih, dt.next_step / 12.0) AS next_deflator
        ) bv
        CROSS JOIN LATERAL (
            SELECT
                dt.next_step,
                dt.next_date,
                dt.next_tax_year,
                dt.is_wo,
                bv.next_salary,
                bv.next_lower,
                bv.next_upper,
                bv.next_deflator,
                CASE
                    WHEN dt.next_date <= h.active_cap_end_date THEN
                        plan2_effective_interest_rate_pct(
                            bv.next_salary, bv.next_lower, bv.next_upper, h.active_rpi_pct, h.active_cap_pct
                        )
                    ELSE
                        plan2_effective_interest_rate_pct(
                            bv.next_salary, bv.next_lower, bv.next_upper, h.future_rpi * 100.0, NULL
                        )
                END AS next_rate_pct,
                plan2_monthly_paye_repayment(bv.next_salary / 12.0, bv.next_lower) AS scheduled_paye
        ) rv
        CROSS JOIN LATERAL (
            SELECT
                rv.next_step,
                rv.next_date,
                rv.next_tax_year,
                rv.is_wo,
                rv.next_salary,
                rv.next_lower,
                rv.next_upper,
                rv.next_deflator,
                rv.next_rate_pct,
                s.closing_balance * (rv.next_rate_pct / 100.0 / 12.0) AS interest_amt,
                LEAST(
                    s.closing_balance + s.closing_balance * (rv.next_rate_pct / 100.0 / 12.0),
                    rv.scheduled_paye
                ) AS paye_amt
        ) n
        WHERE s.step_month < h.total_months
          AND s.closing_balance > 0.01
    )
    SELECT
        step_month,
        month_date,
        tax_year,
        ROUND(annual_salary, 2) AS annual_salary,
        lower_threshold,
        upper_threshold,
        ROUND(annual_interest_rate_pct, 4) AS annual_interest_rate_pct,
        cpih_deflator,
        ROUND(opening_balance, 2) AS opening_balance,
        ROUND(interest_added, 2) AS interest_added,
        ROUND(paye_repayment, 2) AS paye_repayment,
        ROUND(closing_balance, 2) AS closing_balance,
        ROUND(closing_balance / cpih_deflator, 2) AS closing_balance_real,
        ROUND(cum_repaid_nominal, 2) AS cum_repaid_nominal,
        ROUND(cum_repaid_real, 2) AS cum_repaid_real,
        ROUND(cum_interest_nominal, 2) AS cum_interest_nominal,
        ROUND(cum_interest_real, 2) AS cum_interest_real,
        ROUND(written_off_amount, 2) AS written_off_amount,
        ROUND(written_off_amount / cpih_deflator, 2) AS written_off_amount_real,
        is_write_off_month
    FROM sim
);
