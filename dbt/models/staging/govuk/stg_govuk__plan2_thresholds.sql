with source as (

    select * from {{ source('govuk', 'raw_govuk_plan2_thresholds') }}

),

renamed as (

    select
        cast(plan_code as varchar) as plan_code,
        cast(valid_from as date) as valid_from,
        cast(valid_to as date) as valid_to,
        cast(lower_threshold_gbp as integer) as lower_threshold_gbp,
        cast(upper_threshold_gbp as integer) as upper_threshold_gbp,
        cast(monthly_threshold_gbp as integer) as monthly_threshold_gbp,
        cast(weekly_threshold_gbp as integer) as weekly_threshold_gbp,
        cast(source_section as varchar) as source_section,
        cast(source_url as varchar) as source_url,
        cast(source_updated_at as varchar) as source_updated_at
    from source

)

select * from renamed
