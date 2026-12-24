with macro as (

    select * from {{ ref('int_ons__macro_monthly_pivoted') }}

),

bounds as (

    select
        max(period_date) as latest_period_date,
        max(case when awe_yoy_pct is not null then period_date end) as latest_awe_period_date
    from macro

),

final as (

    select
        m.period_date,
        m.calendar_year,
        m.calendar_month,
        m.rpi_yoy_pct,
        m.rpi_index,
        m.cpih_yoy_pct,
        m.cpih_index,
        m.awe_yoy_pct,
        m.rpi_cpih_wedge_pp,
        m.real_wage_growth_pp,
        -- Strictly > (not >=) so trailing 20y/10y windows contain exact 240 / 120 complete months
        (m.period_date > b.latest_awe_period_date - interval 20 year and m.awe_yoy_pct is not null) as is_trailing_20y_window,
        (m.period_date > b.latest_awe_period_date - interval 10 year and m.awe_yoy_pct is not null) as is_trailing_10y_window,
        m.latest_update_date
    from macro m
    cross join bounds b

)

select *
from final
order by period_date
