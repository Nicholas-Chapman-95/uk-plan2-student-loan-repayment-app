{% macro ddl_plan2_monthly_paye_repayment() %}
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
{% endmacro %}
