-- Reconciles our DuckDB SQL interest macro against every live-scraped GOV.UK worked example.
-- Uses LEFT JOIN + empty-table guard so unmatched dates or empty scrapes fail loudly instead of silently passing.
with examples as (

    select * from {{ ref('stg_govuk__plan2_worked_examples') }}

),

policy as (

    select * from {{ ref('dim_plan2_policy_intervals') }}

),

checked as (

    select
        e.annual_income_gbp,
        e.uncapped_interest_rate_pct as govuk_uncapped_pct,
        e.applied_interest_rate_pct as govuk_applied_pct,
        p.valid_from as matched_policy_from,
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
    left join policy p
        on e.as_of_date between p.valid_from and p.valid_to

),

failures as (

    select
        'mismatch_or_unmatched'::varchar as failure_reason,
        annual_income_gbp,
        govuk_uncapped_pct,
        calc_uncapped_pct,
        govuk_applied_pct,
        calc_applied_pct
    from checked
    where matched_policy_from is null
       or abs(govuk_uncapped_pct - calc_uncapped_pct) > 0.01
       or abs(govuk_applied_pct - calc_applied_pct) > 0.01

    union all

    select
        'zero_worked_examples'::varchar as failure_reason,
        null::integer as annual_income_gbp,
        null::double as govuk_uncapped_pct,
        null::double as calc_uncapped_pct,
        null::double as govuk_applied_pct,
        null::double as calc_applied_pct
    from (select count(*) as cnt from examples)
    where cnt = 0

)

select * from failures
