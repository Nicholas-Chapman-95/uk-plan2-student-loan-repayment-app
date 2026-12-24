with source as (

    select * from {{ source('govuk', 'raw_govuk_plan2_worked_examples') }}

),

renamed as (

    select
        cast(plan_code as varchar) as plan_code,
        cast(income_label as varchar) as income_label,
        cast(annual_income_gbp as integer) as annual_income_gbp,
        cast(uncapped_interest_rate_pct as double) as uncapped_interest_rate_pct,
        cast(applied_interest_rate_pct as double) as applied_interest_rate_pct,
        cast(is_capped as boolean) as is_capped,
        cast(as_of_date as date) as as_of_date,
        cast(source_url as varchar) as source_url
    from source

)

select * from renamed
