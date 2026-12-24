{% macro ddl_plan2_effective_interest_rate_pct() %}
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
{% endmacro %}
