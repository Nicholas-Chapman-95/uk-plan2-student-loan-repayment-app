-- Domain invariant checks across public dbt marts (thresholds, rate bands, single active interval, exact 240-month window)
with interval_checks as (

    select
        'invalid_interval_bounds'::varchar as check_name,
        cast(interval_seq as varchar) as detail
    from {{ ref('dim_plan2_policy_intervals') }}
    where duration_days <= 0
       or min_rate_pct > max_rate_pct
       or max_rate_pct > uncapped_max_rate_pct + 0.01
       or pmr_max_rate_saving_pp < 0
       or (is_repayment_era_active and (lower_threshold_gbp is null or upper_threshold_gbp <= lower_threshold_gbp))
       or (is_repayment_era_active and monthly_threshold_gbp != floor(lower_threshold_gbp / 12.0))

    union all

    select
        'current_interval_count_not_one'::varchar as check_name,
        cast(sum(case when is_current_interval then 1 else 0 end) as varchar) as detail
    from {{ ref('dim_plan2_policy_intervals') }}
    having sum(case when is_current_interval then 1 else 0 end) != 1

    union all

    select
        'latest_interval_count_not_one'::varchar as check_name,
        cast(sum(case when is_latest_interval then 1 else 0 end) as varchar) as detail
    from {{ ref('dim_plan2_policy_intervals') }}
    having sum(case when is_latest_interval then 1 else 0 end) != 1

),

macro_checks as (

    select
        'trailing_20y_not_240_months'::varchar as check_name,
        cast(count(*) as varchar) as detail
    from {{ ref('fct_ons_macro_monthly') }}
    where is_trailing_20y_window
    having count(*) != 240

    union all

    select
        'regimes_row_count_not_three'::varchar as check_name,
        cast(count(*) as varchar) as detail
    from {{ ref('dim_ons_macro_regimes') }}
    having count(*) != 3

)

select * from interval_checks
union all
select * from macro_checks
