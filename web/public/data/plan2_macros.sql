-- =============================================================================
-- Single Source of Truth: UK Plan 2 Student Loan DuckDB SQL Macros
-- Executed identically by:
--   1. dbt Core + dbt-duckdb (warehouse marts & GOV.UK reconciliation tests)
--   2. DuckDB-WASM in the browser (live interactive web app)
-- =============================================================================

-- 1. Plan 2 Sliding-Scale Variable Interest Rate with Optional PMR Cap
--    Formula: min(cap, rpi + 3% * clamp((income - lower) / (upper - lower), 0, 1))
--    Returns percentage points (e.g., 5.46 for 5.46%) rounded to 2 d.p. for GOV.UK display,
--    or unrounded decimal rate for monthly compounding.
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

-- 4. Full Monthly Plan 2 Repayment & Overpay-vs-ISA Trajectory Table Macro
--    Tracks BOTH:
--      - Baseline (PAYE only) + investing the lump sum & monthly extra in an ISA
--      - Overpay strategy (PAYE + voluntary lump sum & monthly extra) + investing freed PAYE cash flow once cleared
--    Evaluated on the exact same horizon (through the 30-year write-off month) for apples-to-apples net wealth delta.
CREATE OR REPLACE MACRO simulate_plan2_monthly(
    p_start_balance,
    p_start_salary,
    p_repayment_start_year,
    p_start_date,
    p_salary_growth,
    p_future_rpi,
    p_future_cpih,
    p_threshold_policy,
    p_threshold_growth,
    p_lump_sum,
    p_monthly_overpay,
    p_isa_return,
    p_active_lower,
    p_active_upper,
    p_active_rpi_pct,
    p_active_cap_pct,
    p_active_cap_end_date
) AS TABLE (
    WITH RECURSIVE params AS (
        SELECT
            CAST(p_start_balance AS DOUBLE) AS start_balance,
            CAST(p_start_salary AS DOUBLE) AS start_salary,
            CAST(p_repayment_start_year AS INTEGER) AS rep_start_year,
            CAST(p_start_date AS DATE) AS start_date,
            MAKE_DATE(CAST(p_repayment_start_year AS INTEGER) + 30, 4, 1) AS write_off_date,
            CAST(p_salary_growth AS DOUBLE) AS salary_growth,
            CAST(p_future_rpi AS DOUBLE) AS future_rpi,
            CAST(p_future_cpih AS DOUBLE) AS future_cpih,
            CAST(p_threshold_policy AS VARCHAR) AS threshold_policy,
            CAST(p_threshold_growth AS DOUBLE) AS threshold_growth,
            GREATEST(0.0, CAST(p_lump_sum AS DOUBLE)) AS lump_sum,
            GREATEST(0.0, CAST(p_monthly_overpay AS DOUBLE)) AS monthly_overpay,
            POWER(1.0 + CAST(p_isa_return AS DOUBLE), 1.0 / 12.0) - 1.0 AS isa_monthly_rate,
            CAST(p_active_lower AS DOUBLE) AS active_lower,
            CAST(p_active_upper AS DOUBLE) AS active_upper,
            CAST(p_active_rpi_pct AS DOUBLE) AS active_rpi_pct,
            CAST(p_active_cap_pct AS DOUBLE) AS active_cap_pct,
            CAST(p_active_cap_end_date AS DATE) AS active_cap_end_date
    ),
    horizon AS (
        SELECT
            *,
            GREATEST(
                0,
                CAST(
                    (EXTRACT(YEAR FROM write_off_date) - EXTRACT(YEAR FROM start_date)) * 12
                    + (EXTRACT(MONTH FROM write_off_date) - EXTRACT(MONTH FROM start_date))
                    AS INTEGER
                )
            ) AS total_months
        FROM params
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
        -- Overpay / active strategy state
        opening_balance,
        interest_added,
        paye_repayment,
        voluntary_overpayment,
        total_repayment,
        closing_balance,
        cum_repaid_nominal,
        cum_repaid_real,
        cum_interest_nominal,
        cum_interest_real,
        -- Baseline (PAYE only) counterfactual state
        base_closing_balance,
        base_paye_repayment,
        base_cum_repaid_nominal,
        base_cum_repaid_real,
        base_cum_interest_nominal,
        base_cum_interest_real,
        -- Wealth comparison: Overpay strategy ISA vs Invest-instead ISA
        overpay_strategy_isa,
        invest_instead_isa,
        written_off_amount,
        base_written_off_amount,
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
            LEAST(h.start_balance, h.lump_sum) AS voluntary_overpayment,
            LEAST(h.start_balance, h.lump_sum) AS total_repayment,
            GREATEST(0.0, h.start_balance - LEAST(h.start_balance, h.lump_sum)) AS closing_balance,
            LEAST(h.start_balance, h.lump_sum) AS cum_repaid_nominal,
            LEAST(h.start_balance, h.lump_sum) AS cum_repaid_real,
            0.0::DOUBLE AS cum_interest_nominal,
            0.0::DOUBLE AS cum_interest_real,
            -- Baseline starts without lump sum paid to SLC
            h.start_balance AS base_closing_balance,
            0.0::DOUBLE AS base_paye_repayment,
            0.0::DOUBLE AS base_cum_repaid_nominal,
            0.0::DOUBLE AS base_cum_repaid_real,
            0.0::DOUBLE AS base_cum_interest_nominal,
            0.0::DOUBLE AS base_cum_interest_real,
            -- Overpay strategy starts with £0 in ISA; Invest-instead invests the exact lump sum
            0.0::DOUBLE AS overpay_strategy_isa,
            LEAST(h.start_balance, h.lump_sum) AS invest_instead_isa,
            CASE WHEN h.total_months = 0 THEN GREATEST(0.0, h.start_balance - LEAST(h.start_balance, h.lump_sum)) ELSE 0.0 END AS written_off_amount,
            CASE WHEN h.total_months = 0 THEN h.start_balance ELSE 0.0 END AS base_written_off_amount,
            (h.total_months = 0) AS is_write_off_month
        FROM horizon h

        UNION ALL

        SELECT
            n.next_step AS step_month,
            n.next_date AS month_date,
            n.next_tax_year AS tax_year,
            n.next_salary AS annual_salary,
            n.next_lower AS lower_threshold,
            n.next_upper AS upper_threshold,
            n.next_rate_pct AS annual_interest_rate_pct,
            n.next_deflator AS cpih_deflator,
            -- Active / Overpay strategy
            s.closing_balance AS opening_balance,
            n.act_interest AS interest_added,
            n.act_paye AS paye_repayment,
            n.act_overpay AS voluntary_overpayment,
            n.act_paye + n.act_overpay AS total_repayment,
            CASE
                WHEN n.is_wo THEN 0.0
                ELSE GREATEST(0.0, s.closing_balance + n.act_interest - n.act_paye - n.act_overpay)
            END AS closing_balance,
            s.cum_repaid_nominal + n.act_paye + n.act_overpay AS cum_repaid_nominal,
            s.cum_repaid_real + (n.act_paye + n.act_overpay) / n.next_deflator AS cum_repaid_real,
            s.cum_interest_nominal + n.act_interest AS cum_interest_nominal,
            s.cum_interest_real + n.act_interest / n.next_deflator AS cum_interest_real,
            -- Baseline (PAYE only)
            CASE
                WHEN n.is_wo THEN 0.0
                ELSE GREATEST(0.0, s.base_closing_balance + n.base_interest - n.base_paye)
            END AS base_closing_balance,
            n.base_paye AS base_paye_repayment,
            s.base_cum_repaid_nominal + n.base_paye AS base_cum_repaid_nominal,
            s.base_cum_repaid_real + n.base_paye / n.next_deflator AS base_cum_repaid_real,
            s.base_cum_interest_nominal + n.base_interest AS base_cum_interest_nominal,
            s.base_cum_interest_real + n.base_interest / n.next_deflator AS base_cum_interest_real,
            -- Counterfactual ISAs:
            -- Overpay strategy invests any PAYE freed up once active loan clears earlier than baseline,
            -- plus any unspent monthly_overpay budget once active loan is already £0 while baseline continues.
            s.overpay_strategy_isa * (1.0 + h.isa_monthly_rate)
                + GREATEST(0.0, n.base_paye - n.act_paye)
                + CASE WHEN n.act_overpay < h.monthly_overpay AND s.base_closing_balance > 0.0 THEN (h.monthly_overpay - n.act_overpay) ELSE 0.0 END
                AS overpay_strategy_isa,
            -- Invest-instead strategy invests the monthly_overpay budget each month that the overpay budget is active
            s.invest_instead_isa * (1.0 + h.isa_monthly_rate)
                + CASE WHEN s.base_closing_balance > 0.0 THEN h.monthly_overpay ELSE 0.0 END
                AS invest_instead_isa,
            CASE
                WHEN n.is_wo THEN GREATEST(0.0, s.closing_balance + n.act_interest - n.act_paye - n.act_overpay)
                ELSE 0.0
            END AS written_off_amount,
            CASE
                WHEN n.is_wo THEN GREATEST(0.0, s.base_closing_balance + n.base_interest - n.base_paye)
                ELSE 0.0
            END AS base_written_off_amount,
            n.is_wo AS is_write_off_month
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
        ) base_vars
        CROSS JOIN LATERAL (
            SELECT
                CASE
                    WHEN dt.next_date <= h.active_cap_end_date THEN
                        plan2_effective_interest_rate_pct(
                            base_vars.next_salary,
                            base_vars.next_lower,
                            base_vars.next_upper,
                            h.active_rpi_pct,
                            h.active_cap_pct
                        )
                    ELSE
                        plan2_effective_interest_rate_pct(
                            base_vars.next_salary,
                            base_vars.next_lower,
                            base_vars.next_upper,
                            h.future_rpi * 100.0,
                            NULL
                        )
                END AS next_rate_pct,
                plan2_monthly_paye_repayment(base_vars.next_salary / 12.0, base_vars.next_lower) AS scheduled_paye
        ) rate_vars
        CROSS JOIN LATERAL (
            SELECT
                CASE WHEN s.closing_balance > 0.0 THEN s.closing_balance * (rate_vars.next_rate_pct / 100.0 / 12.0) ELSE 0.0 END AS act_interest,
                CASE WHEN s.base_closing_balance > 0.0 THEN s.base_closing_balance * (rate_vars.next_rate_pct / 100.0 / 12.0) ELSE 0.0 END AS base_interest
        ) int_vars
        CROSS JOIN LATERAL (
            SELECT
                CASE
                    WHEN s.closing_balance <= 0.0 THEN 0.0
                    ELSE LEAST(s.closing_balance + int_vars.act_interest, rate_vars.scheduled_paye)
                END AS act_paye,
                CASE
                    WHEN s.base_closing_balance <= 0.0 THEN 0.0
                    ELSE LEAST(s.base_closing_balance + int_vars.base_interest, rate_vars.scheduled_paye)
                END AS base_paye
        ) paye_vars
        CROSS JOIN LATERAL (
            SELECT
                dt.next_step,
                dt.next_date,
                dt.next_tax_year,
                dt.is_wo,
                base_vars.next_salary,
                base_vars.next_lower,
                base_vars.next_upper,
                base_vars.next_deflator,
                rate_vars.next_rate_pct,
                int_vars.act_interest,
                int_vars.base_interest,
                paye_vars.act_paye,
                paye_vars.base_paye,
                CASE
                    WHEN s.closing_balance <= 0.0 THEN 0.0
                    ELSE LEAST(
                        GREATEST(0.0, s.closing_balance + int_vars.act_interest - paye_vars.act_paye),
                        h.monthly_overpay
                    )
                END AS act_overpay
        ) n
        WHERE s.step_month < h.total_months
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
        ROUND(voluntary_overpayment, 2) AS voluntary_overpayment,
        ROUND(total_repayment, 2) AS total_repayment,
        ROUND(closing_balance, 2) AS closing_balance,
        ROUND(cum_repaid_nominal, 2) AS cum_repaid_nominal,
        ROUND(cum_repaid_real, 2) AS cum_repaid_real,
        ROUND(cum_interest_nominal, 2) AS cum_interest_nominal,
        ROUND(cum_interest_real, 2) AS cum_interest_real,
        ROUND(base_closing_balance, 2) AS base_closing_balance,
        ROUND(base_paye_repayment, 2) AS base_paye_repayment,
        ROUND(base_cum_repaid_nominal, 2) AS base_cum_repaid_nominal,
        ROUND(base_cum_repaid_real, 2) AS base_cum_repaid_real,
        ROUND(base_cum_interest_nominal, 2) AS base_cum_interest_nominal,
        ROUND(base_cum_interest_real, 2) AS base_cum_interest_real,
        ROUND(overpay_strategy_isa, 2) AS overpay_strategy_isa,
        ROUND(invest_instead_isa, 2) AS invest_instead_isa,
        ROUND((overpay_strategy_isa - invest_instead_isa), 2) AS net_wealth_delta_nominal,
        ROUND((overpay_strategy_isa - invest_instead_isa) / cpih_deflator, 2) AS net_wealth_delta_real,
        ROUND(written_off_amount, 2) AS written_off_amount,
        ROUND(base_written_off_amount, 2) AS base_written_off_amount,
        is_write_off_month
    FROM sim
);
