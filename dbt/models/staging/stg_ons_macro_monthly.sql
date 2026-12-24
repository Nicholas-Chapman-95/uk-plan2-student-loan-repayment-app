with raw_macro as (
    select
        cast(series_id as varchar) as series_id,
        cast(metric_key as varchar) as metric_key,
        cast(period_date as date) as period_date,
        cast(year as integer) as year,
        cast(month as integer) as month,
        cast(value as double) as value,
        cast(update_date as varchar) as update_date
    from read_parquet('../data/normalized/raw_ons_macro_monthly.parquet')
)

select
    period_date,
    year,
    month,
    max(case when series_id = 'CZBH' then value end) as rpi_yoy_pct,
    max(case when series_id = 'CHAW' then value end) as rpi_index,
    max(case when series_id = 'L55O' then value end) as cpih_yoy_pct,
    max(case when series_id = 'L522' then value end) as cpih_index,
    max(case when series_id = 'KAC3' then value end) as awe_yoy_pct,
    round(
        max(case when series_id = 'CZBH' then value end)
        - max(case when series_id = 'L55O' then value end),
        2
    ) as rpi_cpih_wedge_pp,
    max(update_date) as latest_update_date
from raw_macro
where period_date >= date '1989-01-01'
group by period_date, year, month
order by period_date
