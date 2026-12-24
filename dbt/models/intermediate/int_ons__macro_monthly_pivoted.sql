with observations as (

    select * from {{ ref('stg_ons__macro_observations') }}
    where period_date >= date '1989-01-01'

),

pivoted as (

    select
        period_date,
        calendar_year,
        calendar_month,
        max(case when series_id = 'CZBH' then metric_value end) as rpi_yoy_pct,
        max(case when series_id = 'CHAW' then metric_value end) as rpi_index,
        max(case when series_id = 'L55O' then metric_value end) as cpih_yoy_pct,
        max(case when series_id = 'L522' then metric_value end) as cpih_index,
        max(case when series_id = 'KAC3' then metric_value end) as awe_yoy_pct,
        max(update_date) as latest_update_date
    from observations
    group by period_date, calendar_year, calendar_month

),

enriched as (

    select
        period_date,
        calendar_year,
        calendar_month,
        rpi_yoy_pct,
        rpi_index,
        cpih_yoy_pct,
        cpih_index,
        awe_yoy_pct,
        round(rpi_yoy_pct - cpih_yoy_pct, 2) as rpi_cpih_wedge_pp,
        case
            when awe_yoy_pct is not null and cpih_yoy_pct is not null
            then round(awe_yoy_pct - cpih_yoy_pct, 2)
        end as real_wage_growth_pp,
        latest_update_date
    from pivoted

)

select *
from enriched
order by period_date
