with macro_20y as (

    select
        period_date,
        rpi_yoy_pct,
        cpih_yoy_pct,
        real_wage_growth_pp
    from {{ ref('int_ons__macro_monthly_pivoted') }}
    where awe_yoy_pct is not null
      and period_date > (
          select max(period_date) - interval 20 year
          from {{ ref('int_ons__macro_monthly_pivoted') }}
          where awe_yoy_pct is not null
      )

),

quantiles as (

    select
        count(*)::integer as window_months,
        min(period_date) as window_start_date,
        max(period_date) as window_end_date,
        round(quantile_cont(real_wage_growth_pp, 0.15), 1) as real_wage_low,
        round(quantile_cont(real_wage_growth_pp, 0.50), 1) as real_wage_mid,
        round(quantile_cont(real_wage_growth_pp, 0.85), 1) as real_wage_high,
        round(quantile_cont(rpi_yoy_pct, 0.25), 1) as rpi_low,
        round(quantile_cont(rpi_yoy_pct, 0.50), 1) as rpi_mid,
        round(quantile_cont(rpi_yoy_pct, 0.75), 1) as rpi_high,
        round(quantile_cont(cpih_yoy_pct, 0.25), 1) as cpih_low,
        round(quantile_cont(cpih_yoy_pct, 0.50), 1) as cpih_mid,
        round(quantile_cont(cpih_yoy_pct, 0.75), 1) as cpih_high
    from macro_20y

),

regimes as (

    select
        'worst'::varchar as regime_key,
        'Low Pay · High Inflation'::varchar as regime_label,
        1 as sort_order,
        round(greatest(0.0, cpih_high + real_wage_low), 1) as nominal_salary_growth_pct,
        real_wage_low as real_wage_growth_pp,
        rpi_high as future_rpi_pct,
        cpih_high as future_cpih_pct,
        window_months,
        window_start_date,
        window_end_date
    from quantiles

    union all

    select
        'base'::varchar as regime_key,
        'Average (ONS Median)'::varchar as regime_label,
        2 as sort_order,
        round(greatest(0.0, cpih_mid + real_wage_mid), 1) as nominal_salary_growth_pct,
        real_wage_mid as real_wage_growth_pp,
        rpi_mid as future_rpi_pct,
        cpih_mid as future_cpih_pct,
        window_months,
        window_start_date,
        window_end_date
    from quantiles

    union all

    select
        'best'::varchar as regime_key,
        'Strong Pay · Low Inflation'::varchar as regime_label,
        3 as sort_order,
        round(greatest(0.0, cpih_low + real_wage_high), 1) as nominal_salary_growth_pct,
        real_wage_high as real_wage_growth_pp,
        rpi_low as future_rpi_pct,
        cpih_low as future_cpih_pct,
        window_months,
        window_start_date,
        window_end_date
    from quantiles

)

select *
from regimes
order by sort_order
