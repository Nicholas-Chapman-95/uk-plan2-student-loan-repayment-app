with source as (

    select * from {{ source('govuk', 'raw_govuk_plan2_interest_rates') }}

),

renamed as (

    select
        cast(plan_code as varchar) as plan_code,
        cast(valid_from as date) as valid_from,
        cast(valid_to as date) as valid_to,
        cast(min_rate_pct as double) as min_rate_pct,
        cast(max_rate_pct as double) as max_rate_pct,
        cast(uncapped_max_rate_pct as double) as uncapped_max_rate_pct,
        cast(pmr_cap_pct as double) as pmr_cap_pct,
        cast(rate_type as varchar) as rate_type,
        cast(is_pmr_capped as boolean) as is_pmr_capped,
        cast(source_section as varchar) as source_section,
        cast(source_url as varchar) as source_url,
        cast(source_updated_at as varchar) as source_updated_at
    from source

)

select * from renamed
