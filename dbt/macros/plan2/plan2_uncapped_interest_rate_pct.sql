{% macro ddl_plan2_uncapped_interest_rate_pct() %}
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
{% endmacro %}
