-- Reconciles our DuckDB SQL interest macro against every live-scraped GOV.UK worked example
-- (e.g., £29,385 -> 4.1%, £35,000 -> 4.82%, £40,000 -> 5.46%, £45,000 -> 6.09% capped at 6%, £52,885 -> 7.1% capped at 6%)
with examples as (
    select * from {{ ref('stg_govuk_plan2_worked_examples') }}
),

policy as (
    select *
    from {{ ref('int_plan2_policy_intervals') }}
),

checked as (
    select
        e.annual_income_gbp,
        e.uncapped_interest_rate_pct as govuk_uncapped_pct,
        e.applied_interest_rate_pct as govuk_applied_pct,
        round(
            plan2_uncapped_interest_rate_pct(
                e.annual_income_gbp,
                p.lower_threshold_gbp,
                p.upper_threshold_gbp,
                p.min_rate_pct
            ),
            2
        ) as calc_uncapped_pct,
        round(
            plan2_effective_interest_rate_pct(
                e.annual_income_gbp,
                p.lower_threshold_gbp,
                p.upper_threshold_gbp,
                p.min_rate_pct,
                p.pmr_cap_pct
            ),
            2
        ) as calc_applied_pct
    from examples e
    inner join policy p
        on e.as_of_date between p.valid_from and p.valid_to
)

select *
from checked
where abs(govuk_uncapped_pct - calc_uncapped_pct) > 0.01
   or abs(govuk_applied_pct - calc_applied_pct) > 0.01
