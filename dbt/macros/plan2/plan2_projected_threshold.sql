{% macro ddl_plan2_projected_threshold() %}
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
{% endmacro %}
