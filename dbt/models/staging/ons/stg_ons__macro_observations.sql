with source as (

    select * from {{ source('ons', 'raw_ons_macro_monthly') }}

),

renamed as (

    select
        concat(cast(series_id as varchar), '__', strftime(cast(period_date as date), '%Y-%m-%d')) as observation_id,
        cast(series_id as varchar) as series_id,
        cast(metric_key as varchar) as metric_key,
        cast(series_title as varchar) as series_title,
        cast(period_date as date) as period_date,
        cast(year as integer) as calendar_year,
        cast(month as integer) as calendar_month,
        cast(value as double) as metric_value,
        cast(source_dataset as varchar) as source_dataset,
        cast(update_date as varchar) as update_date
    from source

)

select * from renamed
