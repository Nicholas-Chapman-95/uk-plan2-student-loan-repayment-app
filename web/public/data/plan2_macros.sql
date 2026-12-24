-- =============================================================================
-- GENERATED FILE — DO NOT EDIT DIRECTLY.
-- Compiled from single-file dbt macros in dbt/macros/plan2/*.sql
-- Executed identically in dbt-duckdb and browser DuckDB-WASM.
-- =============================================================================

-- Plan 2 sliding-scale variable interest rate before any PMR cap:
--   rpi + 3% * clamp((income - lower) / (upper - lower), 0, 1)
CREATE OR REPLACE MACRO plan2_uncapped_interest_rate_pct(
    annual_income,
    lower_threshold,
    upper_threshold,
    rpi_pct
) AS (
    CASE
        WHEN rpi_pct IS NULL OR annual_income IS NULL OR lower_threshold IS NULL OR upper_threshold IS NULL THEN NULL
        WHEN CAST(upper_threshold AS DOUBLE) <= CAST(lower_threshold AS DOUBLE) THEN
            CAST(rpi_pct AS DOUBLE) + CASE WHEN CAST(annual_income AS DOUBLE) > CAST(lower_threshold AS DOUBLE) THEN 3.0 ELSE 0.0 END
        ELSE
            CAST(rpi_pct AS DOUBLE) + 3.0 * LEAST(
                1.0,
                GREATEST(
                    0.0,
                    (CAST(annual_income AS DOUBLE) - CAST(lower_threshold AS DOUBLE))
                    / (CAST(upper_threshold AS DOUBLE) - CAST(lower_threshold AS DOUBLE))
                )
            )
    END
);

-- Effective Plan 2 annual interest rate applying optional Prevailing Market Rate (PMR) cap
CREATE OR REPLACE MACRO plan2_effective_interest_rate_pct(
    annual_income,
    lower_threshold,
    upper_threshold,
    rpi_pct,
    pmr_cap_pct
) AS (
    CASE
        WHEN rpi_pct IS NULL THEN NULL
        WHEN pmr_cap_pct IS NOT NULL THEN
            LEAST(
                CAST(pmr_cap_pct AS DOUBLE),
                plan2_uncapped_interest_rate_pct(annual_income, lower_threshold, upper_threshold, rpi_pct)
            )
        ELSE
            plan2_uncapped_interest_rate_pct(annual_income, lower_threshold, upper_threshold, rpi_pct)
    END
);

-- HMRC PAYE monthly repayment: whole-pound floored monthly threshold & whole-pound floored 9% deduction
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

-- Projects annual Plan 2 lower/upper thresholds by UK tax year (6 April boundary)
-- rounded to the nearest £5 per statutory uprating convention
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

-- Monthly Plan 2 repayment trajectory tracking BOTH the active strategy (with optional
-- voluntary lump-sum / monthly overpayments) and the PAYE-only baseline in parallel.
-- Precomputes the deterministic monthly schedule once via range(), keeping the recursive
-- balance recurrence free of LATERAL joins.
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
    p_lump_sum,
    p_monthly_overpay,
    p_active_lower,
    p_active_upper,
    p_active_rpi_pct,
    p_active_cap_pct,
    p_active_cap_end_date
) AS TABLE (
    WITH RECURSIVE horizon AS MATERIALIZED (
        SELECT
            CASE WHEN CAST(p_start_balance AS DOUBLE) <= 0.01 THEN 0.0 ELSE CAST(p_start_balance AS DOUBLE) END AS start_balance,
            GREATEST(0.0, CAST(p_start_salary AS DOUBLE)) AS start_salary,
            date_trunc('month', CAST(p_start_date AS DATE))::DATE AS start_date,
            MAKE_DATE(CAST(p_graduation_year AS INTEGER) + 1, 4, 1) AS repayment_start_date,
            CAST(p_salary_growth AS DOUBLE) AS salary_growth,
            CAST(p_future_rpi AS DOUBLE) AS future_rpi,
            CAST(p_future_cpih AS DOUBLE) AS future_cpih,
            CAST(p_threshold_policy AS VARCHAR) AS threshold_policy,
            CAST(p_threshold_growth AS DOUBLE) AS threshold_growth,
            GREATEST(0.0, CAST(p_lump_sum AS DOUBLE)) AS lump_sum,
            GREATEST(0.0, CAST(p_monthly_overpay AS DOUBLE)) AS monthly_overpay,
            CAST(p_active_lower AS DOUBLE) AS active_lower,
            CAST(p_active_upper AS DOUBLE) AS active_upper,
            CAST(p_active_rpi_pct AS DOUBLE) AS active_rpi_pct,
            CAST(p_active_cap_pct AS DOUBLE) AS active_cap_pct,
            CAST(p_active_cap_end_date AS DATE) AS active_rate_end_date,
            GREATEST(
                0,
                CAST(
                    (CAST(p_graduation_year AS INTEGER) + 31 - EXTRACT(YEAR FROM date_trunc('month', CAST(p_start_date AS DATE)))) * 12
                    + (4 - EXTRACT(MONTH FROM date_trunc('month', CAST(p_start_date AS DATE))))
                    AS INTEGER
                )
            ) AS total_months
    ),
    step0_policy AS MATERIALIZED (
        SELECT
            h.*,
            CASE
                WHEN EXTRACT(MONTH FROM h.start_date) >= 4 THEN EXTRACT(YEAR FROM h.start_date)
                ELSE EXTRACT(YEAR FROM h.start_date) - 1
            END::INTEGER AS start_tax_year,
            plan2_projected_threshold(
                h.active_lower,
                CASE WHEN EXTRACT(MONTH FROM h.start_date) >= 4 THEN EXTRACT(YEAR FROM h.start_date) ELSE EXTRACT(YEAR FROM h.start_date) - 1 END::INTEGER,
                h.threshold_policy,
                h.threshold_growth
            ) AS start_lower,
            plan2_projected_threshold(
                h.active_upper,
                CASE WHEN EXTRACT(MONTH FROM h.start_date) >= 4 THEN EXTRACT(YEAR FROM h.start_date) ELSE EXTRACT(YEAR FROM h.start_date) - 1 END::INTEGER,
                h.threshold_policy,
                h.threshold_growth
            ) AS start_upper
        FROM horizon h
    ),
    schedule_base AS (
        SELECT
            gs.step_month::INTEGER AS step_month,
            CAST(h.start_date + INTERVAL (gs.step_month) MONTH AS DATE) AS month_date,
            CASE
                WHEN EXTRACT(MONTH FROM (h.start_date + INTERVAL (gs.step_month) MONTH)) >= 4
                THEN EXTRACT(YEAR FROM (h.start_date + INTERVAL (gs.step_month) MONTH))
                ELSE EXTRACT(YEAR FROM (h.start_date + INTERVAL (gs.step_month) MONTH)) - 1
            END::INTEGER AS tax_year,
            h.start_salary * POWER(1.0 + h.salary_growth, FLOOR((gs.step_month - 1) / 12.0)) AS annual_salary,
            POWER(1.0 + h.future_cpih, gs.step_month / 12.0) AS cpih_deflator,
            (gs.step_month = h.total_months) AS is_wo,
            (CAST(h.start_date + INTERVAL (gs.step_month) MONTH AS DATE) < h.repayment_start_date) AS is_in_study,
            h.monthly_overpay,
            h.active_lower,
            h.active_upper,
            h.active_rpi_pct,
            h.active_cap_pct,
            h.active_rate_end_date,
            h.future_rpi,
            h.threshold_policy,
            h.threshold_growth
        FROM horizon h
        CROSS JOIN UNNEST(range(1, h.total_months + 1)) AS gs(step_month)
    ),
    schedule AS MATERIALIZED (
        SELECT
            sb.step_month,
            sb.month_date,
            sb.tax_year,
            sb.annual_salary,
            plan2_projected_threshold(sb.active_lower, sb.tax_year, sb.threshold_policy, sb.threshold_growth) AS lower_threshold,
            plan2_projected_threshold(sb.active_upper, sb.tax_year, sb.threshold_policy, sb.threshold_growth) AS upper_threshold,
            -- Statutory rule: in-study borrowers (before April following graduation) accrue max rate (RPI+3%, capped by PMR)
            CASE
                WHEN sb.active_rate_end_date IS NOT NULL AND sb.month_date <= sb.active_rate_end_date THEN
                    plan2_effective_interest_rate_pct(
                        CASE WHEN sb.is_in_study THEN 1e9 ELSE sb.annual_salary END,
                        plan2_projected_threshold(sb.active_lower, sb.tax_year, sb.threshold_policy, sb.threshold_growth),
                        plan2_projected_threshold(sb.active_upper, sb.tax_year, sb.threshold_policy, sb.threshold_growth),
                        sb.active_rpi_pct,
                        sb.active_cap_pct
                    )
                ELSE
                    plan2_effective_interest_rate_pct(
                        CASE WHEN sb.is_in_study THEN 1e9 ELSE sb.annual_salary END,
                        plan2_projected_threshold(sb.active_lower, sb.tax_year, sb.threshold_policy, sb.threshold_growth),
                        plan2_projected_threshold(sb.active_upper, sb.tax_year, sb.threshold_policy, sb.threshold_growth),
                        sb.future_rpi * 100.0,
                        NULL
                    )
            END AS annual_interest_rate_pct,
            CASE
                WHEN sb.is_in_study THEN 0.0
                ELSE plan2_monthly_paye_repayment(
                    sb.annual_salary / 12.0,
                    plan2_projected_threshold(sb.active_lower, sb.tax_year, sb.threshold_policy, sb.threshold_growth)
                )
            END AS scheduled_paye,
            sb.cpih_deflator,
            sb.monthly_overpay,
            sb.is_wo
        FROM schedule_base sb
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
        voluntary_overpayment,
        closing_balance,
        cum_repaid_nominal,
        cum_repaid_real,
        cum_interest_nominal,
        cum_interest_real,
        cum_voluntary_nominal,
        cum_voluntary_real,
        written_off_amount,
        base_closing_balance,
        base_paye_repayment,
        base_cum_repaid_nominal,
        base_cum_repaid_real,
        base_cum_interest_nominal,
        base_cum_interest_real,
        base_written_off_amount,
        is_write_off_month
    ) AS (
        SELECT
            0 AS step_month,
            h.start_date AS month_date,
            h.start_tax_year AS tax_year,
            h.start_salary AS annual_salary,
            h.start_lower AS lower_threshold,
            h.start_upper AS upper_threshold,
            CASE
                WHEN h.active_rate_end_date IS NOT NULL AND h.start_date <= h.active_rate_end_date THEN
                    plan2_effective_interest_rate_pct(
                        CASE WHEN h.start_date < h.repayment_start_date THEN 1e9 ELSE h.start_salary END,
                        h.start_lower, h.start_upper, h.active_rpi_pct, h.active_cap_pct
                    )
                ELSE
                    plan2_effective_interest_rate_pct(
                        CASE WHEN h.start_date < h.repayment_start_date THEN 1e9 ELSE h.start_salary END,
                        h.start_lower, h.start_upper, h.future_rpi * 100.0, NULL
                    )
            END AS annual_interest_rate_pct,
            1.0::DOUBLE AS cpih_deflator,
            h.start_balance AS opening_balance,
            0.0::DOUBLE AS interest_added,
            0.0::DOUBLE AS paye_repayment,
            CASE WHEN h.total_months = 0 THEN 0.0 ELSE LEAST(h.start_balance, h.lump_sum) END AS voluntary_overpayment,
            CASE WHEN h.total_months = 0 THEN 0.0 ELSE GREATEST(0.0, h.start_balance - LEAST(h.start_balance, h.lump_sum)) END AS closing_balance,
            CASE WHEN h.total_months = 0 THEN 0.0 ELSE LEAST(h.start_balance, h.lump_sum) END AS cum_repaid_nominal,
            CASE WHEN h.total_months = 0 THEN 0.0 ELSE LEAST(h.start_balance, h.lump_sum) END AS cum_repaid_real,
            0.0::DOUBLE AS cum_interest_nominal,
            0.0::DOUBLE AS cum_interest_real,
            CASE WHEN h.total_months = 0 THEN 0.0 ELSE LEAST(h.start_balance, h.lump_sum) END AS cum_voluntary_nominal,
            CASE WHEN h.total_months = 0 THEN 0.0 ELSE LEAST(h.start_balance, h.lump_sum) END AS cum_voluntary_real,
            CASE WHEN h.total_months = 0 THEN h.start_balance ELSE 0.0 END AS written_off_amount,
            CASE WHEN h.total_months = 0 THEN 0.0 ELSE h.start_balance END AS base_closing_balance,
            0.0::DOUBLE AS base_paye_repayment,
            0.0::DOUBLE AS base_cum_repaid_nominal,
            0.0::DOUBLE AS base_cum_repaid_real,
            0.0::DOUBLE AS base_cum_interest_nominal,
            0.0::DOUBLE AS base_cum_interest_real,
            CASE WHEN h.total_months = 0 THEN h.start_balance ELSE 0.0 END AS base_written_off_amount,
            (h.total_months = 0) AS is_write_off_month
        FROM step0_policy h

        UNION ALL

        SELECT
            sc.step_month,
            sc.month_date,
            sc.tax_year,
            sc.annual_salary,
            sc.lower_threshold,
            sc.upper_threshold,
            sc.annual_interest_rate_pct,
            sc.cpih_deflator,
            s.closing_balance,
            CASE WHEN s.closing_balance > 0.01 THEN s.closing_balance * (sc.annual_interest_rate_pct / 1200.0) ELSE 0.0 END,
            CASE WHEN s.closing_balance <= 0.01 THEN 0.0 ELSE LEAST(s.closing_balance * (1.0 + sc.annual_interest_rate_pct / 1200.0), sc.scheduled_paye) END,
            CASE
                WHEN s.closing_balance <= 0.01 THEN 0.0
                ELSE LEAST(
                    GREATEST(0.0, s.closing_balance * (1.0 + sc.annual_interest_rate_pct / 1200.0) - LEAST(s.closing_balance * (1.0 + sc.annual_interest_rate_pct / 1200.0), sc.scheduled_paye)),
                    sc.monthly_overpay
                )
            END,
            CASE
                WHEN sc.is_wo OR s.closing_balance <= 0.01 THEN 0.0
                ELSE GREATEST(0.0, s.closing_balance * (1.0 + sc.annual_interest_rate_pct / 1200.0) - sc.scheduled_paye - sc.monthly_overpay)
            END,
            s.cum_repaid_nominal + CASE
                WHEN s.closing_balance <= 0.01 THEN 0.0
                ELSE LEAST(s.closing_balance * (1.0 + sc.annual_interest_rate_pct / 1200.0), sc.scheduled_paye + sc.monthly_overpay)
            END,
            s.cum_repaid_real + CASE
                WHEN s.closing_balance <= 0.01 THEN 0.0
                ELSE LEAST(s.closing_balance * (1.0 + sc.annual_interest_rate_pct / 1200.0), sc.scheduled_paye + sc.monthly_overpay) / sc.cpih_deflator
            END,
            s.cum_interest_nominal + CASE WHEN s.closing_balance > 0.01 THEN s.closing_balance * (sc.annual_interest_rate_pct / 1200.0) ELSE 0.0 END,
            s.cum_interest_real + CASE WHEN s.closing_balance > 0.01 THEN (s.closing_balance * (sc.annual_interest_rate_pct / 1200.0)) / sc.cpih_deflator ELSE 0.0 END,
            s.cum_voluntary_nominal + CASE
                WHEN s.closing_balance <= 0.01 THEN 0.0
                ELSE LEAST(
                    GREATEST(0.0, s.closing_balance * (1.0 + sc.annual_interest_rate_pct / 1200.0) - sc.scheduled_paye),
                    sc.monthly_overpay
                )
            END,
            s.cum_voluntary_real + CASE
                WHEN s.closing_balance <= 0.01 THEN 0.0
                ELSE LEAST(
                    GREATEST(0.0, s.closing_balance * (1.0 + sc.annual_interest_rate_pct / 1200.0) - sc.scheduled_paye),
                    sc.monthly_overpay
                ) / sc.cpih_deflator
            END,
            CASE
                WHEN sc.is_wo AND s.closing_balance > 0.01
                THEN GREATEST(0.0, s.closing_balance * (1.0 + sc.annual_interest_rate_pct / 1200.0) - sc.scheduled_paye - sc.monthly_overpay)
                ELSE 0.0
            END,
            CASE
                WHEN sc.is_wo OR s.base_closing_balance <= 0.01 THEN 0.0
                ELSE GREATEST(0.0, s.base_closing_balance * (1.0 + sc.annual_interest_rate_pct / 1200.0) - sc.scheduled_paye)
            END,
            CASE WHEN s.base_closing_balance <= 0.01 THEN 0.0 ELSE LEAST(s.base_closing_balance * (1.0 + sc.annual_interest_rate_pct / 1200.0), sc.scheduled_paye) END,
            s.base_cum_repaid_nominal + CASE WHEN s.base_closing_balance <= 0.01 THEN 0.0 ELSE LEAST(s.base_closing_balance * (1.0 + sc.annual_interest_rate_pct / 1200.0), sc.scheduled_paye) END,
            s.base_cum_repaid_real + CASE WHEN s.base_closing_balance <= 0.01 THEN 0.0 ELSE LEAST(s.base_closing_balance * (1.0 + sc.annual_interest_rate_pct / 1200.0), sc.scheduled_paye) / sc.cpih_deflator END,
            s.base_cum_interest_nominal + CASE WHEN s.base_closing_balance > 0.01 THEN s.base_closing_balance * (sc.annual_interest_rate_pct / 1200.0) ELSE 0.0 END,
            s.base_cum_interest_real + CASE WHEN s.base_closing_balance > 0.01 THEN (s.base_closing_balance * (sc.annual_interest_rate_pct / 1200.0)) / sc.cpih_deflator ELSE 0.0 END,
            CASE
                WHEN sc.is_wo AND s.base_closing_balance > 0.01
                THEN GREATEST(0.0, s.base_closing_balance * (1.0 + sc.annual_interest_rate_pct / 1200.0) - sc.scheduled_paye)
                ELSE 0.0
            END,
            sc.is_wo
        FROM sim s
        INNER JOIN schedule sc
            ON sc.step_month = s.step_month + 1
        WHERE s.closing_balance > 0.01 OR s.base_closing_balance > 0.01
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
        ROUND(closing_balance, 2) AS closing_balance,
        ROUND(closing_balance / cpih_deflator, 2) AS closing_balance_real,
        ROUND(cum_repaid_nominal, 2) AS cum_repaid_nominal,
        ROUND(cum_repaid_real, 2) AS cum_repaid_real,
        ROUND(cum_interest_nominal, 2) AS cum_interest_nominal,
        ROUND(cum_interest_real, 2) AS cum_interest_real,
        ROUND(cum_voluntary_nominal, 2) AS cum_voluntary_nominal,
        ROUND(cum_voluntary_real, 2) AS cum_voluntary_real,
        ROUND(written_off_amount, 2) AS written_off_amount,
        ROUND(written_off_amount / cpih_deflator, 2) AS written_off_amount_real,
        ROUND(base_closing_balance, 2) AS base_closing_balance,
        ROUND(base_closing_balance / cpih_deflator, 2) AS base_closing_balance_real,
        ROUND(base_cum_repaid_nominal, 2) AS base_cum_repaid_nominal,
        ROUND(base_cum_repaid_real, 2) AS base_cum_repaid_real,
        ROUND(base_cum_interest_nominal, 2) AS base_cum_interest_nominal,
        ROUND(base_cum_interest_real, 2) AS base_cum_interest_real,
        ROUND(base_written_off_amount, 2) AS base_written_off_amount,
        ROUND(base_written_off_amount / cpih_deflator, 2) AS base_written_off_amount_real,
        is_write_off_month
    FROM sim
);
