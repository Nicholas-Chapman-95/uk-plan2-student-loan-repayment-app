{% macro register_plan2_duckdb_macros() %}
{% if execute %}
  {# Registers the hardened scalar Plan 2 macros matching sql/plan2_macros.sql (verified by tests/test_plan2_sql_macros.py) #}
  {% set macro_sql %}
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
  {% endset %}
  {% do run_query(macro_sql) %}
{% endif %}
{% endmacro %}
