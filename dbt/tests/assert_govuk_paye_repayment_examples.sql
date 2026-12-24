-- Reconciles HMRC whole-pound floored PAYE monthly repayment macro against GOV.UK examples
with examples as (
    select * from {{ ref('seed_govuk_paye_worked_examples') }}
),

checked as (
    select
        example_id,
        expected_monthly_repayment_gbp,
        plan2_monthly_paye_repayment(monthly_income_gbp, annual_threshold_gbp) as calc_monthly_repayment_gbp
    from examples
)

select *
from checked
where calc_monthly_repayment_gbp != expected_monthly_repayment_gbp
