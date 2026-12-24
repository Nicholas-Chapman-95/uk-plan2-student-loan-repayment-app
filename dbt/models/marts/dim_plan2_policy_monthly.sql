with intervals as (

    select * from {{ ref('int_plan2__policy_intervals') }}

),

macro as (

    select * from {{ ref('int_ons__macro_monthly_pivoted') }}

),

span as (

    select
        date_trunc('month', min(valid_from))::date as start_month,
        date_trunc('month', max(valid_to))::date as end_month
    from intervals

),

months as (

    select
        cast(unnest(generate_series(start_month, end_month, interval 1 month)) as date) as month_date
    from span

),

latest_cpih as (

    select cpih_index as latest_cpih_index
    from macro
    where cpih_index is not null
    order by period_date desc
    limit 1

),

final as (

    select
        m.month_date,
        cast(extract(year from m.month_date) as integer) as calendar_year,
        cast(extract(month from m.month_date) as integer) as calendar_month,
        case
            when extract(month from m.month_date) >= 4
            then cast(extract(year from m.month_date) as integer)
            else cast(extract(year from m.month_date) as integer) - 1
        end as uk_tax_year,
        i.plan_code,
        i.is_repayment_era_active,
        i.lower_threshold_gbp,
        i.upper_threshold_gbp,
        i.monthly_threshold_gbp,
        i.is_threshold_freeze_era,
        i.march_rpi_pct,
        i.min_rate_pct,
        i.max_rate_pct,
        i.uncapped_max_rate_pct,
        i.pmr_cap_pct,
        i.rate_type,
        i.is_pmr_capped,
        i.cap_regime,
        i.pmr_max_rate_saving_pp,
        o.rpi_yoy_pct as ons_rpi_yoy_pct,
        o.cpih_yoy_pct as ons_cpih_yoy_pct,
        o.awe_yoy_pct as ons_awe_yoy_pct,
        o.rpi_cpih_wedge_pp,
        o.real_wage_growth_pp,
        o.cpih_index as ons_cpih_index,
        case
            when o.cpih_yoy_pct is not null then round(i.min_rate_pct - o.cpih_yoy_pct, 2)
        end as real_min_rate_vs_cpih_pp,
        case
            when o.cpih_yoy_pct is not null then round(i.max_rate_pct - o.cpih_yoy_pct, 2)
        end as real_max_rate_vs_cpih_pp,
        case
            when i.lower_threshold_gbp is not null and o.cpih_index is not null
            then round(i.lower_threshold_gbp * (lc.latest_cpih_index / o.cpih_index), 0)
        end as lower_threshold_real_latest_gbp
    from months m
    -- Evaluate policy active on the 15th of each month so April 6 threshold updates take effect in April
    inner join intervals i
        on (m.month_date + interval 14 day)::date between i.valid_from and i.valid_to
    left join macro o
        on m.month_date = o.period_date
    cross join latest_cpih lc

)

select *
from final
order by month_date
